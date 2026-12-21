import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawn, type ChildProcess } from 'node:child_process';
import { cpSync, existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, readlinkSync, realpathSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { cli, jsonOut, root } from '../../../checks/lib.ts';
test('init makes a folder that fuzzes clean', async () => {
  const cwd = mkdtempSync(join(tmpdir(), 'bgc-cli-'));
  try {
    const made = await cli(['init', 'demo', '--template', 'cards'], { cwd });
    assert.equal(made.code, 0, made.stderr);
    // bgc is on the PATH only once the new folder's own install has run, so the next steps say so.
    assert.match(made.stdout, /Next: cd demo && npm install, then npx bgc fuzz \./);
    assert.ok(existsSync(join(cwd, 'demo/assets/card-01.png')));
    assert.ok(existsSync(join(cwd, 'demo/tsconfig.json')), 'init writes tsconfig.json');
    const pkg = JSON.parse(readFileSync(join(cwd, 'demo/package.json'), 'utf8'));
    assert.equal(pkg.scripts.typecheck, 'tsc --noEmit', 'init adds a typecheck script');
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

test('dev starts a host, pushes the game, seats bots at every seat but one and prints a table that loads', { timeout: 300_000 }, async () => {
  const cwd = mkdtempSync(join(tmpdir(), 'bgc-dev-'));
  let child: ChildProcess | undefined;
  try {
    assert.equal((await cli(['init', 'demo'], { cwd })).code, 0);
    // Stands in for the Designer's `npm install`, as in the ui-stage test.
    symlinkSync(join(root, 'node_modules'), join(cwd, 'demo/node_modules'), 'junction');
    child = spawn(process.execPath, [join(root, 'packages/cli/src/main.ts'), 'dev', 'demo', '--json'], { cwd });
    const closed = new Promise<number | null>((done) => child!.on('close', done));
    const { tableUrl } = await new Promise<{ tableUrl: string }>((done, fail) => {
      let stdout = '';
      let stderr = '';
      child!.stderr!.on('data', (d) => (stderr += d));
      child!.stdout!.on('data', (d) => stdout.includes('\n') || ((stdout += d), stdout.includes('\n') && done(JSON.parse(stdout))));
      closed.then((code) => fail(new Error(`bgc dev exited early (${code}): ${stderr}`)));
    });
    assert.equal((await fetch(tableUrl)).status, 200);
    const table = await (await fetch(tableUrl.replace('/t/', '/api/v1/tables/'))).json();
    assert.deepEqual(table.seats.map((s: { bot: boolean }) => s.bot), table.seats.map((_: unknown, i: number) => i > 0));
    child.kill('SIGINT');
    assert.equal(await closed, 130, 'Ctrl-C exits with the interrupt code');
    await assert.rejects(fetch(tableUrl), 'and the host is down');
  } finally {
    child?.kill();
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
    for (const c of ['npm install', 'npx bgc rules check .', 'npx bgc sim .', 'npx bgc fuzz .', 'npx bgc bots .', 'npx bgc push .', 'npx bgc dev .', '.agents/skills', 'src/cards.ts', 'assets/']) assert.ok(readme.includes(c), c);
    assert.ok(!readme.includes('cards.csv') && !readme.includes('images/'), 'generated README points at src/cards.ts and assets/');
    assert.ok(readme.trim().split('\n').length <= 20);
  } finally {
    rmSync(cwd, { recursive: true, force: true });
  }
});

test('dev refuses a seat count the game cannot take before it starts a host', async () => {
  const cwd = mkdtempSync(join(tmpdir(), 'bgc-dev-'));
  try {
    assert.equal((await cli(['init', 'demo'], { cwd })).code, 0);
    const res = await cli(['dev', 'demo', '--seats', '99'], { cwd });
    assert.equal(res.code, 1);
    assert.match(res.stderr, /played by \d+ to \d+ seats, not 99/);
  } finally {
    rmSync(cwd, { recursive: true, force: true });
  }
});

test('init --csv refuses image path traversal and duplicate destination basenames', async () => {
  const cwd = mkdtempSync(join(tmpdir(), 'bgc-cli-sec-'));
  try {
    const csvDir = join(cwd, 'in');
    mkdirSync(join(csvDir, 'images/a'), { recursive: true });
    mkdirSync(join(csvDir, 'images/b'), { recursive: true });
    writeFileSync(join(csvDir, 'marker.txt'), 'CANARY_OUTSIDE_IMAGES_DIR\n');
    writeFileSync(join(csvDir, 'traversal.csv'), 'id,image\ncanary-card,../marker.txt\n');

    const trav = await cli(['init', 'demo-game', '--csv', join(csvDir, 'traversal.csv')], { cwd });
    assert.notEqual(trav.code, 0);
    assert.match(trav.stderr, /must stay inside/);
    assert.ok(!existsSync(join(cwd, 'demo-game/assets/marker.txt')));

    cpSync(join(import.meta.dirname, '../templates/cards/images/card-01.png'), join(csvDir, 'images/a/card.png'));
    cpSync(join(import.meta.dirname, '../templates/cards/images/card-02.png'), join(csvDir, 'images/b/card.png'));
    writeFileSync(join(csvDir, 'dup-basename.csv'), 'id,image\nc1,a/card.png\nc2,b/card.png\n');

    const dup = await cli(['init', 'dup-game', '--csv', join(csvDir, 'dup-basename.csv')], { cwd });
    assert.notEqual(dup.code, 0);
    assert.match(dup.stderr, /Duplicate asset filename "card\.png"/);
    assert.ok(!existsSync(join(cwd, 'dup-game/assets/card.png')));
  } finally {
    rmSync(cwd, { recursive: true, force: true });
  }
});
