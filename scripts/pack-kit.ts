// Packs the published Kit packages as npm tarballs (ADR 0006 (g)): compiled to JS, because Node won't strip types
// under node_modules, with .d.ts types, exact pins between Kit packages, and the built shell in runtime.
// `presentation`, `shell` and `host` ship as source: bundlers read them (bgc for a game's frame, the Platform for /play
// and its Workers), and they import CSS, audio or `cloudflare:workers`. `shell` is apps/web, with its built stylesheet.
// Usage: node scripts/pack-kit.ts [out dir, default .pack] [--version <v>]   prints the version and tarball paths as JSON
// With --version (CI only) the tarballs carry that version, and the script refuses one already on npm: a published
// number is never reused (ticket 61). Without it, a local build is stamped <package version>-local.<commit>.
import { build } from 'esbuild';
import { execFileSync, spawnSync } from 'node:child_process';
import { cpSync, mkdirSync, readdirSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';

const root = resolve(import.meta.dirname, '..');
const args = process.argv.slice(2);
const flag = args.indexOf('--version');
const release = flag >= 0 ? args.splice(flag, 2)[1] : undefined;
if (flag >= 0 && !release) throw new Error('--version needs a version.');
const out = resolve(args[0] ?? join(root, '.pack'));
const KIT = ['core', 'tabletop', 'sandbox', 'runtime', 'cli', 'presentation', 'shell', 'host'] as const;
const dirOf = (k: (typeof KIT)[number]) => join(root, k === 'shell' ? 'apps/web' : `packages/${k}`);
// Entry points per package (src-relative); each becomes dist/<name>.js. An empty list ships src/ as it is.
const ENTRIES: Record<(typeof KIT)[number], string[]> = {
  core: ['index.ts', 'room.ts'], tabletop: ['index.ts', 'physics/index.ts'], sandbox: ['index.ts', 'worker.ts'], runtime: ['stack.ts'], cli: ['main.ts'], presentation: [], shell: [], host: [],
};
// Folders copied as-is beside dist/: what the code reads by path at run time.
// Subpaths served from the shipped src/ for a Worker bundler (host imports these; Node can't run them as TS).
const SOURCE_EXPORTS: Partial<Record<(typeof KIT)[number], Record<string, string | { types: string; default: string }>>> = {
  tabletop: { './physics': { types: './dist/physics/index.d.ts', default: './dist/physics/index.js' } },
  core: { './room': { types: './dist/room.d.ts', default: './dist/room.js' } }, // compiled: the sandbox imports it in Node too
  sandbox: { './realm': './src/realm.ts' },
  runtime: { './api': './src/api.ts', './catalog': './src/catalog.ts', './health': './src/health.ts', './limits': './src/limits.ts', './local': './src/local.ts', './log': './src/log.ts', './players': './src/players.ts', './push': './src/push.ts', './quick-match': './src/quick-match.ts', './retention': './src/retention.ts', './room': './src/worker/index.ts', './security': './src/security.ts' },
};
const EXTRA: Partial<Record<(typeof KIT)[number], string[]>> = { cli: ['skills', 'templates', 'schemas'], runtime: ['src'], sandbox: ['src'] };
// Unexported files omitted when staging source folders (shell exports ./dist/app.css; runtime exports ./dist/stack.js; sandbox exports ./dist/index.js & ./dist/worker.js).
const EXCLUDE_SRC: Partial<Record<(typeof KIT)[number], string[]>> = {
  shell: ['src/app.css', 'src/voice/worker.ts', 'src/voice/convert.ts', 'src/voice/voices.ts'], // the voice worker ships built
  runtime: ['src/stack.ts', 'src/catalog-node.ts', 'src/backup.ts', 'src/miniflare.ts'],
  sandbox: ['src/index.ts', 'src/worker.ts'],
};

const json = (p: string) => JSON.parse(readFileSync(p, 'utf8'));
const pkgs = Object.fromEntries(KIT.map((k) => [k, json(join(dirOf(k), 'package.json'))]));
for (const k of KIT) if (pkgs[k].version !== pkgs.core.version) throw new Error(`Kit packages share one version: ${k} is ${pkgs[k].version}, core is ${pkgs.core.version}.`);
const commit = () => execFileSync('git', ['rev-parse', '--short', 'HEAD'], { cwd: root, encoding: 'utf8' }).trim();
const version: string = release ?? `${pkgs.core.version}-local.${commit()}`;
if (release) {
  // Fails closed: a registry that can't be read is not proof that a version is free.
  for (const k of KIT) {
    const res = await fetch(`https://registry.npmjs.org/${pkgs[k].name.replace('/', '%2f')}/${version}`);
    if (res.status === 200) throw new Error(`${pkgs[k].name}@${version} is already on npm, so it can't be packed again. Pick a new version.`);
    if (res.status !== 404) throw new Error(`npm answered ${res.status} for ${pkgs[k].name}@${version}, so pack-kit can't tell whether that version is free.`);
  }
}
const installed = (dep: string) => json(join(root, 'node_modules', dep, 'package.json')).version as string;
const pinDeps = (deps?: Record<string, string>) =>
  deps && Object.fromEntries(Object.entries(deps).map(([d, r]) => [d, d.startsWith('@boardgamecommons/') ? version : r === '*' ? `^${installed(d)}` : r]));
const extraMeta = (p: Record<string, any>) => ({
  license: 'Apache-2.0',
  ...(p.sideEffects !== undefined ? { sideEffects: p.sideEffects } : {}),
  ...(p.optionalDependencies ? { optionalDependencies: pinDeps(p.optionalDependencies) } : {}),
  ...(p.peerDependencies ? { peerDependencies: pinDeps(p.peerDependencies) } : {}),
  ...(p.peerDependenciesMeta ? { peerDependenciesMeta: p.peerDependenciesMeta } : {}),
});

rmSync(out, { recursive: true, force: true });
const webDist = join(out, '.web-dist');
const web = spawnSync(process.execPath, [join(root, 'apps/web/build.ts'), '--out', webDist], { encoding: 'utf8' });
if (web.status !== 0) throw new Error(`apps/web build failed: ${web.stderr || web.stdout}`);
const dts = join(out, '.dts');
execFileSync(process.execPath, [join(root, 'node_modules/typescript/bin/tsc'), '-p', join(root, 'tsconfig.json'), '--noEmit', 'false', '--declaration', '--emitDeclarationOnly', '--outDir', dts], { stdio: 'inherit' });

// Emit compact declarations for the compiled tabletop primitives. The workspace keeps the full source documentation.
const tabletopConfig = join(dts, 'tabletop.json');
writeFileSync(tabletopConfig, JSON.stringify({
  extends: join(root, 'tsconfig.json'),
  compilerOptions: { rootDir: root, outDir: join(dts, 'compact'), declaration: true, emitDeclarationOnly: true, noEmit: false, removeComments: true, typeRoots: [join(root, 'node_modules/@types')] },
  include: [join(dirOf('tabletop'), 'src/**/*.ts')],
}));
execFileSync(process.execPath, [join(root, 'node_modules/typescript/bin/tsc'), '-p', tabletopConfig], { stdio: 'inherit' });

const walk = (d: string): string[] => readdirSync(d).flatMap((f) => (statSync(join(d, f)).isDirectory() ? walk(join(d, f)) : [join(d, f)]));
const tarballs: string[] = [];
for (const k of KIT) {
  const src = dirOf(k);
  const stage = join(out, k);
  const excluded = new Set((EXCLUDE_SRC[k] ?? []).map((rel) => join(src, rel)));
  const keep = (p: string) => !excluded.has(p);
  if (!ENTRIES[k].length) {
    cpSync(join(src, 'src'), join(stage, 'src'), { recursive: true, filter: keep });
    if (k === 'shell') {
      for (const f of ['app.css', 'voice/worker.js', 'voice/worker.js.LEGAL.txt', 'voice/screams']) cpSync(join(webDist, f), join(stage, 'dist', f), { recursive: true });
      cpSync(join(src, 'voice-files.mjs'), join(stage, 'voice-files.mjs'));
    }
    const p = pkgs[k];
    const manifest = {
      name: p.name, version, type: 'module',
      repository: { type: 'git', url: 'git+https://github.com/boardgamecommons/kit.git', directory: dirOf(k).slice(root.length + 1) },
      exports: p.exports,
      dependencies: pinDeps(p.dependencies) ?? {},
      ...extraMeta(p),
    };
    writeFileSync(join(stage, 'package.json'), `${JSON.stringify(manifest, null, 2)}\n`);
    tarballs.push(join(out, execFileSync('npm', ['pack', stage, '--pack-destination', out, '--silent'], { encoding: 'utf8' }).trim().split('\n').at(-1)!));
    continue;
  }
  await build({
    entryPoints: ENTRIES[k].map((e) => join(src, 'src', e)),
    outdir: join(stage, 'dist'),
    // The kernel and room entry points share one copy of the rules and undo cache.
    splitting: k === 'core',
    bundle: true, minify: true, packages: 'external', platform: 'node', format: 'esm', target: 'node26', logLevel: 'warning',
  });
  const declarations = join(dts, k === 'tabletop' ? 'compact' : '', 'packages', k, 'src');
  for (const f of walk(declarations)) {
    const to = join(stage, 'dist', f.slice(declarations.length));
    mkdirSync(resolve(to, '..'), { recursive: true });
    writeFileSync(to, readFileSync(f, 'utf8').replace(/(from\s+['"]\.{1,2}\/[^'"]+)\.ts(['"])/g, '$1.js$2'));
  }
  for (const e of EXTRA[k] ?? []) cpSync(join(src, e), join(stage, e), { recursive: true, filter: keep });
  // Without its 66 MB of files the voice worker can do nothing, so a Designer's install doesn't carry it.
  if (k === 'runtime') cpSync(webDist, join(stage, 'shell'), { recursive: true, filter: (p) => p !== join(webDist, 'voice') });
  const p = pkgs[k];
  const main = ENTRIES[k][0].replace(/\.ts$/, '');
  const manifest: Record<string, unknown> = {
    name: p.name, version, type: 'module', engines: { node: '>=26' },
    // npm provenance rejects a publish whose repository doesn't match the workflow's repo.
    repository: { type: 'git', url: 'git+https://github.com/boardgamecommons/kit.git', directory: `packages/${k}` },
    ...(k === 'cli' ? { bin: { bgc: './dist/main.js' } } : { exports: { '.': { types: `./dist/${main}.d.ts`, default: `./dist/${main}.js` }, ...SOURCE_EXPORTS[k] } }),
    dependencies: pinDeps(p.dependencies) ?? {},
    ...extraMeta(p),
  };
  writeFileSync(join(stage, 'package.json'), `${JSON.stringify(manifest, null, 2)}\n`);
  const name = execFileSync('npm', ['pack', stage, '--pack-destination', out, '--silent'], { encoding: 'utf8' }).trim().split('\n').at(-1)!;
  tarballs.push(join(out, name));
}
rmSync(dts, { recursive: true, force: true });
rmSync(webDist, { recursive: true, force: true });
console.log(JSON.stringify({ version, tarballs }));
