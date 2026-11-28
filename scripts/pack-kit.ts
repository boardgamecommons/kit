// Packs the five published Kit packages as npm tarballs (ADR 0006 (g)): compiled to JS, because Node won't
// strip types under node_modules, with .d.ts types, exact pins between Kit packages, and the built shell in runtime.
// Usage: node scripts/pack-kit.ts [out dir, default .pack]   prints the tarball paths as JSON
import { build } from 'esbuild';
import { execFileSync, spawnSync } from 'node:child_process';
import { cpSync, mkdirSync, readdirSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';

const root = resolve(import.meta.dirname, '..');
const out = resolve(process.argv[2] ?? join(root, '.pack'));
const KIT = ['core', 'tabletop', 'sandbox', 'runtime', 'cli'] as const;
// Entry points per package (src-relative); each becomes dist/<name>.js.
const ENTRIES: Record<(typeof KIT)[number], string[]> = {
  core: ['index.ts'], tabletop: ['index.ts'], sandbox: ['index.ts', 'worker.ts'], runtime: ['stack.ts'], cli: ['main.ts'],
};
// Folders copied as-is beside dist/: what the code reads by path at run time.
const EXTRA: Partial<Record<(typeof KIT)[number], string[]>> = { cli: ['skills', 'templates', 'schemas'], runtime: ['src'] };

const json = (p: string) => JSON.parse(readFileSync(p, 'utf8'));
const pkgs = Object.fromEntries(KIT.map((k) => [k, json(join(root, 'packages', k, 'package.json'))]));
const version: string = pkgs.core.version;
for (const k of KIT) if (pkgs[k].version !== version) throw new Error(`Kit packages share one version: ${k} is ${pkgs[k].version}, core is ${version}.`);
const installed = (dep: string) => json(join(root, 'node_modules', dep, 'package.json')).version as string;

rmSync(out, { recursive: true, force: true });
const web = spawnSync(process.execPath, [join(root, 'apps/web/build.ts')], { encoding: 'utf8' });
if (web.status !== 0) throw new Error(`apps/web build failed: ${web.stderr || web.stdout}`);
const dts = join(out, '.dts');
execFileSync(process.execPath, [join(root, 'node_modules/typescript/bin/tsc'), '-p', join(root, 'tsconfig.json'), '--noEmit', 'false', '--declaration', '--emitDeclarationOnly', '--outDir', dts], { stdio: 'inherit' });

const walk = (d: string): string[] => readdirSync(d).flatMap((f) => (statSync(join(d, f)).isDirectory() ? walk(join(d, f)) : [join(d, f)]));
const tarballs: string[] = [];
for (const k of KIT) {
  const src = join(root, 'packages', k);
  const stage = join(out, k);
  await build({
    entryPoints: ENTRIES[k].map((e) => join(src, 'src', e)),
    outdir: join(stage, 'dist'),
    bundle: true, packages: 'external', platform: 'node', format: 'esm', target: 'node26', logLevel: 'warning',
  });
  for (const f of walk(join(dts, 'packages', k, 'src'))) {
    const to = join(stage, 'dist', f.slice(join(dts, 'packages', k, 'src').length));
    mkdirSync(resolve(to, '..'), { recursive: true });
    writeFileSync(to, readFileSync(f, 'utf8').replace(/(from\s+['"]\.{1,2}\/[^'"]+)\.ts(['"])/g, '$1.js$2'));
  }
  for (const e of EXTRA[k] ?? []) cpSync(join(src, e), join(stage, e), { recursive: true });
  if (k === 'runtime') cpSync(join(root, 'apps/web/dist'), join(stage, 'shell'), { recursive: true });
  cpSync(join(root, 'LICENSES/Apache-2.0.txt'), join(stage, 'LICENSE'));

  const p = pkgs[k];
  const main = ENTRIES[k][0].replace(/\.ts$/, '');
  const deps = Object.fromEntries(Object.keys(p.dependencies ?? {}).map((d) => [d, d.startsWith('@boardgamecommons/') ? version : `^${installed(d)}`]));
  const manifest: Record<string, unknown> = {
    name: p.name, version, license: p.license, type: 'module', engines: { node: '>=26' },
    // npm provenance rejects a publish whose repository doesn't match the workflow's repo.
    repository: { type: 'git', url: 'git+https://github.com/boardgamecommons/kit.git', directory: `packages/${k}` },
    ...(k === 'cli' ? { bin: { bgc: './dist/main.js' } } : { exports: { '.': { types: `./dist/${main}.d.ts`, default: `./dist/${main}.js` } } }),
    dependencies: deps,
  };
  writeFileSync(join(stage, 'package.json'), `${JSON.stringify(manifest, null, 2)}\n`);
  const name = execFileSync('npm', ['pack', stage, '--pack-destination', out, '--silent'], { encoding: 'utf8' }).trim().split('\n').at(-1)!;
  tarballs.push(join(out, name));
}
rmSync(dts, { recursive: true, force: true });
console.log(JSON.stringify({ version, tarballs }));
