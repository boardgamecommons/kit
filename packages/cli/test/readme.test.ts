// The README says one changed line of Crosslight's rules carries through to everything else. This makes that change and asks.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { cpSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { admit, hostOf } from '@boardgamecommons/core';
import * as before from '../templates/grid/src/index.ts';

const root = resolve(import.meta.dirname, '../../..');

test("the README's one-rule change does what its picture shows", async (t) => {
  const [, file, was, now] = readFileSync(join(root, 'README.md'), 'utf8').match(/```diff (\S+)\n-(.+)\n\+(.+)\n```/)!;
  const dir = mkdtempSync(join(tmpdir(), 'bgc-readme-'));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  cpSync(join(root, file, '..'), dir, { recursive: true });
  const rules = readFileSync(join(root, file), 'utf8');
  assert.equal(rules.split(was).length, 2, 'the line is there to change');
  writeFileSync(join(dir, 'index.ts'), rules.replace(was, now));
  const after: typeof before = await import(join(dir, 'index.ts'));

  const lamp = (id: string, seat: string, x: number, y: number, face: number) => ({ id, seat, x, y, face });
  const lamps = [lamp('back', 's0', 0, 6, 0), lamp('front', 's0', 2, 4, 0), lamp('spare', 's0', 5, 6, 0), lamp('rival', 's1', 2, 0, 2), lamp('b2', 's1', 1, 0, 2), lamp('b3', 's1', 6, 1, 3)];
  const move = { lamp: 'back', to: '2,6', face: 0 };
  assert.deepEqual(before.play(lamps, move).out, []);
  assert.deepEqual(after.play(lamps, move).out.map((l) => l.id), ['rival']);
  // The bot finds it too.
  const state = { seats: ['s0', 's1'], turn: 0, moves: 0, lamps };
  assert.deepEqual(after.default.computeBotMove!(state, 's0', { next: () => 0 } as never), move);
  assert.deepEqual((await admit(hostOf(after.default), ['s0', 's1'], { matches: 3 })).problems, []);
});
