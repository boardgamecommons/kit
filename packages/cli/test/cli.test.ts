import { test } from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { cli, jsonOut } from '../../../checks/lib.ts';
test('init makes a folder that fuzzes clean', async () => {
  const cwd = mkdtempSync(join(tmpdir(), 'bgc-cli-'));
  try {
    const made = await cli(['init', 'demo', '--template', 'cards'], { cwd });
    assert.equal(made.code, 0, made.stderr);
    // bgc is on the PATH only once the new folder's own install has run, so the next steps say so.
    assert.match(made.stdout, /Next: cd demo && npm install, then npx bgc fuzz \./);
    assert.ok(existsSync(join(cwd, 'demo/assets/card-01.png')));
    const fuzzed = await cli(['fuzz', 'demo', '--seeds', '10', '--json'], { cwd });
    assert.equal(fuzzed.code, 0, fuzzed.stderr);
    assert.deepEqual(jsonOut(fuzzed), { leaks: 0, nondeterministic: 0 });
    const sim =jsonOut(await cli(['sim', 'demo', '--seed', 'x', '--seats', '3', '--json'], { cwd }));
    assert.ok(sim.moves > 0 && sim.hash);
    assert.notEqual((await cli(['init', 'demo', '--template', 'cards'], { cwd })).code, 0, 'init does not overwrite');
  } finally {
    rmSync(cwd, { recursive: true, force: true });
  }
});

test('bots counts a stuck game as a deadlock and exits non-zero', async () => {
  const run = await cli(['bots', join(import.meta.dirname, 'fixtures/stuck'), '--matches', '2', '--json']);
  assert.notEqual(run.code, 0);
  const out = jsonOut(run);
  assert.equal(out.completed, 0);
  assert.equal(out.deadlocks, 2);
});

test('bad input gets a plain sentence and a non-zero exit', async () => {
  for (const args of [['fly'], ['sim'], ['sim', 'nope'], ['bots', 'hex', '--bot', 'sharp'], ['fuzz', 'hex', '--seeds', 'x'], ['sim', 'hex', '--wat'], ['init', 'x', '--template', 'chess']]) {
    const run = await cli(args);
    assert.notEqual(run.code, 0, args.join(' '));
    assert.match(run.stderr, /^\S.*\.\s*$/s, args.join(' '));
  }
});

test('bgc --help and bgc help print usage and exit 0', async () => {
  for (const flag of ['--help', '-h', 'help']) {
    const run = await cli([flag]);
    assert.equal(run.code, 0, flag);
    assert.match(run.stdout, /Usage: bgc <command>/, flag);
    assert.match(run.stdout, /init <name>/, flag);
  }
});

test('init without --template uses cards, the one template', async () => {
  const cwd = mkdtempSync(join(tmpdir(), 'bgc-cli-'));
  try {
    const made = await cli(['init', 'plain'], { cwd });
    assert.equal(made.code, 0, made.stderr);
    assert.ok(existsSync(join(cwd, 'plain/assets/card-01.png')));
  } finally {
    rmSync(cwd, { recursive: true, force: true });
  }
});
