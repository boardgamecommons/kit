// K-1 (ADR 0006 (f)): the Kit works installed from npm, not only inside this workspace.
// Packs the Kit packages, installs the tarballs in an empty folder outside the repo, makes a game with
// `bgc init` (with the presentation stack installed beside it), checks its locked rules, simulates it, then starts the installed Reference host, pushes the game,
// seats a player and plays one move. Green here is the trigger for extracting the `kit` repo.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync, spawnSync } from 'node:child_process';
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { root } from './lib.ts';

const run = (cmd: string, args: string[], cwd: string) => execFileSync(cmd, args, { cwd, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] });
const lastJson = (s: string) => JSON.parse(s.trim().split('\n').at(-1)!);

// Runs inside the installed project, so every import resolves from its node_modules, never from this repo.
const HOST = `
import { startStack } from '@boardgamecommons/runtime';
import { execFile } from 'node:child_process';
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { promisify } from 'node:util';
const stack = await startStack({ dataDir: mkdtempSync(join(tmpdir(), 'bgc-k1-data-')) });
try {
  const { stdout } = await promisify(execFile)('node_modules/.bin/bgc', ['push', 'my-game', '--registry', stack.apiUrl, '--json']);
  const pushed = JSON.parse(stdout.trim().split('\\n').at(-1));
  const post = async (path, body) => (await fetch(stack.apiUrl + path, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) })).json();
  const table = await post('/api/v1/tables', { linkToken: pushed.linkToken, seats: 2, bots: [1] });
  const seat = await post('/api/v1/tables/' + table.tableId + '/join', { nickname: 'Ada' });
  const ws = new WebSocket(stack.apiUrl.replace(/^http/, 'ws') + '/api/v1/tables/' + table.tableId + '/ws?token=' + seat.token);
  const frames = [];
  let wake = () => {};
  ws.addEventListener('message', (e) => { const m = JSON.parse(String(e.data)); if (m.t === 'frame') { frames.push(m.frame); wake(); } });
  const until = (pred) => new Promise((ok, no) => {
    const t = setTimeout(() => no(new Error('timed out; last frame ' + JSON.stringify(frames.at(-1)))), 15000);
    const check = () => { const f = frames.find(pred); if (f) { clearTimeout(t); ok(f); } };
    wake = check; check();
  });
  const mine = await until((f) => f.activeSeats.includes(seat.seat) && f.legalMoves.length > 0);
  ws.send(JSON.stringify({ t: 'move', move: mine.legalMoves[0], clientMoveId: 'k1' }));
  const after = await until((f) => f.seq > mine.seq);
  ws.close();
  console.log(JSON.stringify({ versionId: pushed.versionId, seat: seat.seat, before: mine.seq, after: after.seq }));
} finally {
  await stack.stop();
}
`;

test('a bgc init game installed from packed tarballs checks, simulates and plays on the installed Reference host', { timeout: 600_000 }, () => {
  const dir = mkdtempSync(join(tmpdir(), 'bgc-k1-'));
  try {
    const { version, tarballs } = lastJson(run(process.execPath, [join(root, 'scripts/pack-kit.ts'), join(dir, 'pack')], root));
    assert.match(version, /^\d+\.\d+\.\d+-local\.[0-9a-f]+$/, 'a local pack is stamped -local.<commit>, never a number npm could hold');
    const app = join(dir, 'app');
    run('mkdir', [app], dir);
    writeFileSync(join(app, 'package.json'), '{"name":"k1","private":true,"type":"module"}\n');
    // The game's table imports the presentation stack, at the versions the CLI's template names.
    const template = JSON.parse(readFileSync(join(root, 'packages/cli/templates/cards/package.json'), 'utf8'));
    const stack = Object.entries({ ...template.dependencies, ...template.devDependencies }).map(([name, range]) => `${name}@${range}`);
    run('npm', ['install', '--no-audit', '--no-fund', '--silent', ...tarballs, ...stack], app);
    const bgc = join(app, 'node_modules/.bin/bgc');
    // The bgc-rules-schema skill sends a Designer's agent to this file.
    assert.ok(existsSync(join(app, 'node_modules/@boardgamecommons/cli/schemas/rules.schema.json')), 'the installed CLI ships the rules schema');

    // Consumers typechecking source-shipped entry points must pass tsc --noEmit without extra ambient includes.
    writeFileSync(
      join(app, 'tsconfig.json'),
      JSON.stringify({
        compilerOptions: {
          target: 'es2024',
          lib: ['es2024', 'dom', 'dom.iterable'],
          module: 'nodenext',
          moduleResolution: 'nodenext',
          strict: true,
          noEmit: true,
          allowImportingTsExtensions: true,
          skipLibCheck: true,
          jsx: 'react-jsx',
        },
        include: ['consumer-check.ts'],
      }, null, 2) + '\n',
    );
    writeFileSync(
      join(app, 'consumer-check.ts'),
      "import { mount, play } from '@boardgamecommons/presentation';\nimport { MatchRoom } from '@boardgamecommons/runtime/room';\nvoid mount; void play; void MatchRoom;\n",
    );
    const tsc = spawnSync(process.execPath, [join(root, 'node_modules/typescript/bin/tsc'), '--noEmit', '-p', 'tsconfig.json'], { cwd: app, encoding: 'utf8' });
    assert.equal(tsc.status, 0, `consumer tsc --noEmit failed:\n${tsc.stdout}${tsc.stderr}`);

    run(bgc, ['init', 'my-game', '--template', 'cards'], app);
    const pkg = JSON.parse(readFileSync(join(app, 'my-game/package.json'), 'utf8'));
    assert.equal(pkg.dependencies['@boardgamecommons/cli'], version, 'bgc init pins the exact Kit version');
    assert.equal(pkg.dependencies['pixi.js'], template.dependencies['pixi.js'], 'bgc init names the presentation stack');
    assert.ok(existsSync(join(app, 'my-game/ui/main.ts')), 'bgc init writes the table UI');

    assert.equal(lastJson(run(bgc, ['rules', 'check', 'my-game', '--json'], app)).ok, true);
    // The example rules test bgc init writes runs against the installed Kit (ticket 73).
    run('npm', ['test', '--silent'], join(app, 'my-game'));
    assert.ok(lastJson(run(bgc, ['sim', 'my-game', '--json'], app)).outcome, 'the simulated match finishes');
    // An installed CLI has no packages/games, so its errors must not send a Designer there.
    const missing = spawnSync(bgc, ['sim', 'no-such-game'], { cwd: app, encoding: 'utf8' });
    assert.notEqual(missing.status, 0);
    assert.match(missing.stderr, /There is no game at "no-such-game": that folder has no bgc.json\./);

    // The Platform deploys the hosted host from npm: its source and the runtime subpaths it imports must resolve.
    const resolved = run(process.execPath, ['--input-type=module', '-e', "for (const s of ['@boardgamecommons/host/api', '@boardgamecommons/host/frames', '@boardgamecommons/runtime/api', '@boardgamecommons/runtime/catalog', '@boardgamecommons/runtime/room']) console.log(import.meta.resolve(s))"], app).trim().split('\n');
    assert.equal(resolved.length, 5);
    for (const url of resolved) assert.ok(existsSync(new URL(url)), `installed file exists: ${url}`);

    writeFileSync(join(app, 'host.mjs'), HOST);
    const played = lastJson(run(process.execPath, ['host.mjs'], app));
    assert.match(played.versionId, /^my-game@1\.0\.0\+/);
    assert.ok(played.after > played.before, 'the seated move advanced the table');
  } finally {
    rmSync(dir, { recursive: true, force: true, maxRetries: 5 });
  }
});
