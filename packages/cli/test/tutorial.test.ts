import { test } from 'node:test';
import assert from 'node:assert/strict';
import { cpSync, mkdtempSync, readFileSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { cli, jsonOut, root } from '../../../checks/lib.ts';

test('tutorial check fails, and publishing stops, once the rules lose a move the lesson teaches', async () => {
  const cwd = mkdtempSync(join(tmpdir(), 'bgc-tutorial-'));
  const dir = join(cwd, 'hex');
  try {
    cpSync(join(root, 'packages/games/hex'), dir, { recursive: true, filter: (from) => !from.includes('node_modules') });
    symlinkSync(join(root, 'node_modules'), join(cwd, 'node_modules'));
    const good = await cli(['tutorial', 'check', 'hex', '--json'], { cwd });
    assert.equal(good.code, 0, good.stderr);
    assert.deepEqual(jsonOut(good), { ok: true, steps: 11, endings: 1, problems: [] });

    const rules = join(dir, 'src/index.ts');
    const before = readFileSync(rules, 'utf8');
    const after = before.replace("if (canSwap(s, seat)) moves.push({ kind: 'swap' });", '').replace('if (!canSwap(s, seat)) return', 'if (true) return');
    assert.notEqual(after, before);
    writeFileSync(rules, after);
    const bad = await cli(['tutorial', 'check', 'hex'], { cwd });
    assert.equal(bad.code, 1);
    assert.match(bad.stdout + bad.stderr, /Step 2: .*You can only swap on your first move\./);
    const pushed = await cli(['push', 'hex', '--registry', 'http://127.0.0.1:9'], { cwd });
    assert.notEqual(pushed.code, 0);
    assert.match(pushed.stdout + pushed.stderr, /Step 2: /, 'it says so before it reaches the host');
  } finally {
    rmSync(cwd, { recursive: true, force: true });
  }
});

test('tutorial show gives the table at a step and what may be played there', async () => {
  const run = await cli(['tutorial', 'show', join(root, 'packages/games/hex'), '--step', '2', '--json']);
  assert.equal(run.code, 0, run.stderr);
  const { step, active } = jsonOut(run);
  assert.equal(step, 2);
  assert.ok(active[0].legalMoves.some((m: { kind: string }) => m.kind === 'swap'));
});
