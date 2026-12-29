import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { admit, hostOf, type Game } from '@boardgamecommons/core';
import fixture from './fixtures/options/src/index.ts';
import { checkRulesRandomness } from '../src/bundle.ts';
import { invariants } from '../src/invariants.ts';
import { fuzz } from '../src/play.ts';

const game = fixture as unknown as Game;

test('a derived secret, absent from the literal token search, changes the spectator projection', async () => {
  const result = await fuzz({ ...game, projectView: (s: any, seat) => seat === null ? s.secret.length : null }, 1, 2, 0);
  assert.ok(result.notes.some(n => n.includes('a spectator')));
});

test('a fair bot cannot choose based on a hidden token', async () => {
  await assert.rejects(fuzz({ ...game, fairBot: true, computeBotMove: (s: any) => s.secret }, 1, 2, 0), /hidden state affected the bot/);
});

test('lossy states fail before JSON host normalisation', async () => {
  await assert.rejects(fuzz({ ...game, setup: () => ({ points: NaN }) }, 1, 2, 0), /JSON round trip/);
});

test('whole-game fuzz enforces termination without changing partial host admission', async () => {
  const host = hostOf(game);
  const seats = ['s0', 's1'];
  const limits = { matches: 1, moves: 1 };
  assert.deepEqual((await admit(host, seats, limits)).problems, []);
  const { problems } = await admit(host, seats, { ...limits, inspect: invariants(host) });
  assert.equal(problems[0].kind, 'stuck');
});

test('rules scan follows imports, ignores comments and excludes unrelated UI', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'bgc-rules-'));
  try {
    writeFileSync(join(dir, 'bgc.json'), JSON.stringify({ id: 'scan', name: 'Scan', version: '1.0.0', rules: 'index.ts',
      ai: { art: 'none', audio: 'none', code: 'none', text: 'none' } }));
    writeFileSync(join(dir, 'index.ts'), "export { draw } from './draw.ts'; // Date.now()");
    writeFileSync(join(dir, 'ui.ts'), 'Math.random()');
    for (const api of ['Math.random', 'Date.now']) {
      writeFileSync(join(dir, 'draw.ts'), `export const draw = () => ${api}();`);
      await assert.rejects(checkRulesRandomness(dir), { message: new RegExp(api) });
    }
    writeFileSync(join(dir, 'draw.ts'), 'export const draw = () => 4;');
    await checkRulesRandomness(dir);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});
