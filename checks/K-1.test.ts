// K-1 (ADR 0006 (f)): the Kit works installed from npm, not only inside this workspace.
// Packs the Kit packages, installs the tarballs in an empty folder outside the repo, makes a game with
// `bgc init` (with the presentation stack installed beside it), checks its locked rules, simulates it, then starts the installed Reference host, pushes the game,
// seats a player and plays one move. Green here is the trigger for extracting the `kit` repo.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync, spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, statSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { build } from 'esbuild';
import { root } from './lib.ts';

const run = (cmd: string, args: string[], cwd: string) => execFileSync(cmd, args, { cwd, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] });
const lastJson = (s: string) => JSON.parse(s.trim().split('\n').at(-1)!);

function measureNodeModules(dir: string): { bytes: number; packages: number } {
  let bytes = 0;
  let packages = 0;
  const walk = (d: string) => {
    for (const entry of readdirSync(d, { withFileTypes: true })) {
      if (entry.isSymbolicLink()) continue;
      const p = join(d, entry.name);
      if (entry.isDirectory()) {
        if (entry.name !== '.bin') walk(p);
      } else {
        bytes += statSync(p).size;
        if (entry.name === 'package.json') packages++;
      }
    }
  };
  walk(dir);
  return { bytes, packages };
}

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

test('a bgc init game installed from packed tarballs checks, simulates and plays on the installed Reference host', { timeout: 600_000 }, async () => {
  const dir = mkdtempSync(join(tmpdir(), 'bgc-k1-'));
  try {
    const { version, tarballs } = lastJson(run(process.execPath, [join(root, 'scripts/pack-kit.ts'), join(dir, 'pack')], root));
    assert.match(version, /^\d+\.\d+\.\d+-local\.[0-9a-f]+$/, 'a local pack is stamped -local.<commit>, never a number npm could hold');
    const app = join(dir, 'app');
    run('mkdir', [app], dir);
    writeFileSync(join(app, 'package.json'), '{"name":"k1","private":true,"type":"module"}\n');
    // The game's table imports the presentation stack, at the versions the CLI's template names.
    const template = JSON.parse(readFileSync(join(root, 'packages/cli/templates/cards/package.json'), 'utf8'));
    const stack = [...Object.entries(template.dependencies), ...Object.entries(template.devDependencies ?? {})].map(([name, range]) => `${name}@${range}`);
    run('npm', ['install', '--no-audit', '--no-fund', '--silent', ...tarballs, ...stack], app);
    const baseline = JSON.parse(readFileSync(join(root, 'scripts/consumer-install.baseline.json'), 'utf8')) as { maxBytes: number; maxPackages: number };
    const install = measureNodeModules(join(app, 'node_modules'));
    console.log(`K-1 consumer node_modules: ${(install.bytes / (1024 * 1024)).toFixed(2)} MiB (${install.bytes} bytes, ${install.packages} packages; budget ${baseline.maxBytes} bytes, ${baseline.maxPackages} packages)`);
    assert.ok(install.bytes <= baseline.maxBytes, `consumer node_modules ${install.bytes} bytes exceeds budget ${baseline.maxBytes} bytes`);
    assert.ok(install.packages <= baseline.maxPackages, `consumer node_modules ${install.packages} packages exceeds budget ${baseline.maxPackages} packages`);

    const bgc = join(app, 'node_modules/.bin/bgc');
    // The bgc-rules-schema skill sends a Designer's agent to this file.
    assert.ok(existsSync(join(app, 'node_modules/@boardgamecommons/cli/schemas/rules.schema.json')), 'the installed CLI ships the rules schema');

    const tsc = join(root, 'node_modules/typescript/bin/tsc');

    // Consumers typechecking source-shipped entry points must pass tsc --noEmit without extra ambient includes.
    // Browser and non-Node Worker subpaths must typecheck without Node types.
    const consumerCompilerOptions = {
      target: 'es2024',
      lib: ['es2024', 'dom', 'dom.iterable'],
      module: 'nodenext',
      moduleResolution: 'nodenext',
      strict: true,
      noEmit: true,
      allowImportingTsExtensions: true,
      skipLibCheck: true,
      jsx: 'react-jsx',
    };
    writeFileSync(
      join(app, 'tsconfig.consumer.json'),
      JSON.stringify({
        compilerOptions: consumerCompilerOptions,
        include: ['consumer-check.ts'],
      }, null, 2) + '\n',
    );
    writeFileSync(
      join(app, 'consumer-check.ts'),
      [
        "import { mount, play } from '@boardgamecommons/presentation';",
        "import { Shell } from '@boardgamecommons/shell';",
        "import hostFrames from '@boardgamecommons/host/frames';",
        "import { catalogOn } from '@boardgamecommons/runtime/catalog';",
        "import { MatchRoom } from '@boardgamecommons/runtime/room';",
        "import { shellSecurityHeaders } from '@boardgamecommons/runtime/security';",
        'void mount; void play; void Shell; void hostFrames; void catalogOn; void MatchRoom; void shellSecurityHeaders;',
      ].join('\n') + '\n',
    );
    const consumerTsc = spawnSync(process.execPath, [tsc, '--noEmit', '-p', 'tsconfig.consumer.json'], { cwd: app, encoding: 'utf8' });
    assert.equal(consumerTsc.status, 0, `consumer tsc --noEmit failed:\n${consumerTsc.stdout}${consumerTsc.stderr}`);

    // API subpaths rely on node:crypto / Buffer and must typecheck cleanly with only @types/node enabled.
    const nodeTypesRoot = join(dir, 'node-types');
    mkdirSync(nodeTypesRoot, { recursive: true });
    symlinkSync(join(root, 'node_modules/@types/node'), join(nodeTypesRoot, 'node'));
    writeFileSync(
      join(app, 'tsconfig.consumer-api.json'),
      JSON.stringify({
        compilerOptions: {
          ...consumerCompilerOptions,
          typeRoots: [nodeTypesRoot],
          types: ['node'],
        },
        include: ['consumer-api-check.ts'],
      }, null, 2) + '\n',
    );
    writeFileSync(
      join(app, 'consumer-api-check.ts'),
      [
        "import hostApi, { Catalog, MatchRoom } from '@boardgamecommons/host/api';",
        "import { handleApi } from '@boardgamecommons/runtime/api';",
        'void hostApi; void Catalog; void MatchRoom; void handleApi;',
      ].join('\n') + '\n',
    );
    const consumerApiTsc = spawnSync(process.execPath, [tsc, '--noEmit', '-p', 'tsconfig.consumer-api.json'], { cwd: app, encoding: 'utf8' });
    assert.equal(consumerApiTsc.status, 0, `consumer API tsc --noEmit failed:\n${consumerApiTsc.stdout}${consumerApiTsc.stderr}`);

    run(bgc, ['init', 'my-game', '--template', 'cards'], app);
    const pkg = JSON.parse(readFileSync(join(app, 'my-game/package.json'), 'utf8'));
    assert.equal(pkg.dependencies['@boardgamecommons/cli'], version, 'bgc init pins the exact Kit version');
    assert.equal(pkg.dependencies['pixi.js'], template.dependencies['pixi.js'], 'bgc init names the presentation stack');
    assert.equal(pkg.scripts.typecheck, 'tsc --noEmit', 'bgc init adds a typecheck script');
    assert.ok(existsSync(join(app, 'my-game/tsconfig.json')), 'bgc init writes tsconfig.json');
    assert.ok(existsSync(join(app, 'my-game/ui/main.ts')), 'bgc init writes the table UI');

    // Consumer TypeScript check: scaffolded game compiles cleanly, and all compiled Kit .d.ts files check with skipLibCheck off.
    const gameTsc = spawnSync(process.execPath, [tsc, '--noEmit'], { cwd: join(app, 'my-game'), encoding: 'utf8' });
    assert.equal(gameTsc.status, 0, `scaffolded game tsc --noEmit failed:\n${gameTsc.stdout}${gameTsc.stderr}`);
    const kitDtsEntry = join(app, 'check-kit-dts.ts');
    writeFileSync(
      kitDtsEntry,
      [
        "import type * as core from '@boardgamecommons/core';",
        "import type * as tabletop from '@boardgamecommons/tabletop';",
        "import type * as sandbox from '@boardgamecommons/sandbox';",
        "import type * as runtime from '@boardgamecommons/runtime';",
        'export type KitDts = [typeof core, typeof tabletop, typeof sandbox, typeof runtime];',
      ].join('\n') + '\n',
    );
    const dtsTsc = spawnSync(process.execPath, [tsc, '--noEmit', '--target', 'es2024', '--module', 'nodenext', '--moduleResolution', 'nodenext', '--strict', kitDtsEntry], { cwd: app, encoding: 'utf8' });
    assert.equal(dtsTsc.status, 0, `installed Kit .d.ts tsc --noEmit failed:\n${dtsTsc.stdout}${dtsTsc.stderr}`);

    assert.equal(lastJson(run(bgc, ['rules', 'check', 'my-game', '--json'], app)).ok, true);
    // The example rules test bgc init writes runs against the installed Kit (ticket 73).
    run('npm', ['test', '--silent'], join(app, 'my-game'));
    assert.ok(lastJson(run(bgc, ['sim', 'my-game', '--json'], app)).outcome, 'the simulated match finishes');
    // An installed CLI has no packages/games, so its errors must not send a Designer there.
    const missing = spawnSync(bgc, ['sim', 'no-such-game'], { cwd: app, encoding: 'utf8' });
    assert.notEqual(missing.status, 0);
    assert.match(missing.stderr, /There is no game at "no-such-game": that folder has no bgc\.json\./);

    // The Platform deploys the hosted host from npm: its source and the runtime subpaths it imports must resolve.
    const resolved = run(process.execPath, ['--input-type=module', '-e', "for (const s of ['@boardgamecommons/host/api', '@boardgamecommons/host/frames', '@boardgamecommons/runtime/api', '@boardgamecommons/runtime/catalog', '@boardgamecommons/runtime/room', '@boardgamecommons/runtime/security']) console.log(import.meta.resolve(s))"], app).trim().split('\n');
    assert.equal(resolved.length, 6);
    for (const url of resolved) assert.ok(existsSync(new URL(url)), `installed file exists: ${url}`);
    assert.ok(existsSync(new URL('./quickjs-metered.wasm', resolved[0])), 'the hosted rules engine ships');

    // Downstream bundlers must bundle every source-shipped browser and Worker package from installed tarballs.
    const browserBundle = await build({
      stdin: {
        contents: "import * as presentation from '@boardgamecommons/presentation';\nimport * as shell from '@boardgamecommons/shell';\nimport '@boardgamecommons/shell/shell.css';\nexport { presentation, shell };\n",
        resolveDir: app,
        loader: 'ts',
      },
      bundle: true,
      write: false,
      outdir: join(app, 'out-browser'),
      platform: 'browser',
      format: 'esm',
      target: 'es2022',
      jsx: 'automatic',
      loader: { '.wav': 'dataurl' },
      logLevel: 'silent',
    });
    assert.ok(browserBundle.outputFiles.some((f) => f.path.endsWith('.js') && f.contents.length > 0), 'browser bundle emits JS');
    assert.ok(browserBundle.outputFiles.some((f) => f.path.endsWith('.css') && f.contents.length > 0), 'browser bundle emits CSS');

    const workerBundle = await build({
      stdin: {
        contents: "import * as hostApi from '@boardgamecommons/host/api';\nimport * as hostFrames from '@boardgamecommons/host/frames';\nimport * as runtimeApi from '@boardgamecommons/runtime/api';\nimport * as runtimeCatalog from '@boardgamecommons/runtime/catalog';\nimport * as runtimeRoom from '@boardgamecommons/runtime/room';\nimport * as runtimeSecurity from '@boardgamecommons/runtime/security';\nexport { hostApi, hostFrames, runtimeApi, runtimeCatalog, runtimeRoom, runtimeSecurity };\n",
        resolveDir: app,
        loader: 'ts',
      },
      bundle: true,
      write: false,
      outdir: join(app, 'out-worker'),
      platform: 'browser',
      format: 'esm',
      target: 'es2022',
      // Wrangler hands a .wasm file to the Worker as a compiled module.
      external: ['cloudflare:workers', 'node:*', '*.wasm'],
      logLevel: 'silent',
    });
    assert.ok(workerBundle.outputFiles.some((f) => f.path.endsWith('.js') && f.contents.length > 0), 'Worker bundle emits JS');

    writeFileSync(join(app, 'host.mjs'), HOST);
    const played = lastJson(run(process.execPath, ['host.mjs'], app));
    assert.match(played.versionId, /^my-game@1\.0\.0\+/);
    assert.ok(played.after > played.before, 'the seated move advanced the table');
  } finally {
    rmSync(dir, { recursive: true, force: true, maxRetries: 5 });
  }
});
