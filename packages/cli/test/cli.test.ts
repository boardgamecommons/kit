import { test } from 'node:test';
import assert from 'node:assert/strict';
import { cpSync, existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, readlinkSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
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

// A one-card CSV beside an images/ folder, with the given header and row.
const csvIn = (dir: string, header: string, row: string) => {
  mkdirSync(join(dir, 'in/images'), { recursive: true });
  cpSync(join(import.meta.dirname, '../templates/cards/images/card-01.png'), join(dir, 'in/images/card-01.png'));
  writeFileSync(join(dir, 'in/cards.csv'), `${header}\n${row}\n`);
  return join(dir, 'in/cards.csv');
};

test('init --csv names the columns the rules read and warns when the CSV lacks them', async () => {
  const cwd = mkdtempSync(join(tmpdir(), 'bgc-cli-'));
  try {
    const lacking = await cli(['init', 'bare', '--csv', csvIn(cwd, 'id,name,image', 'a,A,card-01.png')], { cwd });
    assert.equal(lacking.code, 0, lacking.stderr);
    for (const column of ['suit', 'value']) assert.match(lacking.stderr, new RegExp(`lacks the columns.*\\b${column}\\b`), column);
    const having = await cli(['init', 'full', '--csv', csvIn(cwd, 'id,name,suit,value,image', 'a,A,Ember,1,card-01.png')], { cwd });
    assert.equal(having.code, 0, having.stderr);
    assert.equal(having.stderr, '');
    for (const column of ['suit', 'value']) assert.match(having.stdout, new RegExp(`rules read the columns.*\\b${column}\\b`), column);
  } finally {
    rmSync(cwd, { recursive: true, force: true });
  }
});

test('init links .claude/skills to .agents/skills and writes a README naming the commands', async () => {
  const cwd = mkdtempSync(join(tmpdir(), 'bgc-cli-'));
  try {
    assert.equal((await cli(['init', 'demo'], { cwd })).code, 0);
    assert.equal(readlinkSync(join(cwd, 'demo/.claude/skills')), '../.agents/skills', 'a relative link');
    assert.equal(realpathSync(join(cwd, 'demo/.claude/skills')), realpathSync(join(cwd, 'demo/.agents/skills')));
    assert.ok(readdirSync(join(cwd, 'demo/.claude/skills')).includes('bgc-brief'));
    const readme = readFileSync(join(cwd, 'demo/README.md'), 'utf8');
    for (const c of ['npm install', 'npx bgc rules check .', 'npx bgc sim .', 'npx bgc fuzz .', 'npx bgc bots .', 'npx bgc push .', 'npx bgc dev .', '.agents/skills']) assert.ok(readme.includes(c), c);
    assert.ok(readme.trim().split('\n').length <= 20);
  } finally {
    rmSync(cwd, { recursive: true, force: true });
  }
});
