// Verifies that the packed public API surface of all published Kit packages (manifests, exports,
// CLI binaries, peerDependencies, and TypeScript symbol signatures) matches the committed baseline.
// Usage: node scripts/check-api-surface.ts [--update]
import assert from 'node:assert/strict';
import { build } from 'esbuild';
import { execFileSync } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { API, DiagnosticCategory, NodeBuilderFlags, SignatureKind, SymbolFlags, type Checker, type Emitter, type InterfaceType, type Symbol as TsSymbol } from 'typescript/unstable/sync';

type ExportTarget = string | { types?: string; default?: string };
type Manifest = { name: string; exports?: Record<string, ExportTarget>; bin?: Record<string, string>; dependencies?: Record<string, string>; peerDependencies?: Record<string, string> };
type PackageApi = { exports?: Record<string, ExportTarget>; bin?: Record<string, string>; peerDependencies?: Record<string, string>; symbols?: Record<string, Record<string, string>> };
type Snapshot = Record<string, PackageApi>;

const root = resolve(import.meta.dirname, '..');
const baselinePath = join(root, 'scripts/api-surface.baseline.json');
const update = process.argv.includes('--update');
const sortObj = <T>(obj: Record<string, T>): Record<string, T> =>
  Object.fromEntries(Object.entries(obj).sort(([a], [b]) => a.localeCompare(b)));
const norm = (text: string, stage: string): string =>
  text.replaceAll(stage, '<stage>').replace(/-local\.[0-9a-f]+/g, '').replace(/\s+/g, ' ').trim();

function describeClass(t: TsSymbol, checker: Checker, emitter: Emitter, flags: number): string {
  const ctorType = checker.getTypeOfSymbol(t);
  const bases = checker.getBaseTypes(checker.getDeclaredTypeOfSymbol(t) as InterfaceType).map((b) => checker.typeToString(b, undefined, flags));
  const ctors = ctorType
    ? checker.getSignaturesOfType(ctorType, SignatureKind.Construct).map((sig) =>
        `constructor(${sig.getParameters().map((p) => `${p.name}: ${checker.typeToString(checker.getTypeOfSymbol(p) ?? checker.getUnknownType(), undefined, flags)}`).join(', ')})`)
    : [];
  const members = [...t.getMembers().values()]
    .filter((m) => !m.name.startsWith('#') && m.name !== '__constructor' && !m.declarations.some((d) => { const n = d.resolve(); return n ? /^\s*private\b/.test(emitter.printNode(n)) : false; }))
    .sort((a, b) => a.name.localeCompare(b.name))
    .map((m) => `${m.name}: ${checker.typeToString(checker.getTypeOfSymbol(m) ?? checker.getUnknownType(), undefined, flags)}`);
  return `class ${t.name}${bases.length ? ` extends ${bases.join(', ')}` : ''} { ${[...ctors, ...members].join('; ')} }`;
}

function describeSymbol(sym: TsSymbol, checker: Checker, emitter: Emitter, stage: string): string {
  const aliased = sym.flags & SymbolFlags.Alias ? checker.getAliasedSymbol(sym) : sym;
  const target = checker.isUnknownSymbol(aliased) ? sym : aliased;
  const flags = NodeBuilderFlags.NoTruncation;
  if (target.flags & SymbolFlags.Class) return norm(describeClass(target, checker, emitter, flags), stage);
  const parts: string[] = [];
  if (target.flags & SymbolFlags.Value) parts.push(checker.typeToString(checker.getTypeOfSymbol(target) ?? checker.getUnknownType(), undefined, flags));
  if (target.flags & SymbolFlags.Type) {
    const decls = target.declarations.map((d) => d.resolve()).filter((n): n is NonNullable<typeof n> => Boolean(n))
      .map((n) => emitter.printNode(n).replace(/^(?:export\s+)?(?:declare\s+)?/, ''));
    if (decls.length) parts.push(decls.join('; '));
  }
  return norm(parts.join(' | ') || 'unknown', stage);
}

function diffRecords(prefix: string, expected: Record<string, unknown>, actual: Record<string, unknown>, diffs: string[]): void {
  for (const key of [...new Set([...Object.keys(expected), ...Object.keys(actual)])].sort()) {
    const path = prefix ? `${prefix} ${key}` : key;
    if (!(key in expected)) diffs.push(`+ ${path}: ${JSON.stringify(actual[key])}`);
    else if (!(key in actual)) diffs.push(`- ${path}: ${JSON.stringify(expected[key])}`);
    else if (JSON.stringify(expected[key]) !== JSON.stringify(actual[key])) {
      const e = expected[key], a = actual[key];
      if (e && a && typeof e === 'object' && typeof a === 'object' && !Array.isArray(e) && !Array.isArray(a)) {
        diffRecords(path, e as Record<string, unknown>, a as Record<string, unknown>, diffs);
      } else diffs.push(`~ ${path}:\n    expected: ${JSON.stringify(e)}\n    actual:   ${JSON.stringify(a)}`);
    }
  }
}

const stage = mkdtempSync(join(tmpdir(), 'bgc-api-'));
try {
  execFileSync(process.execPath, [join(root, 'scripts/pack-kit.ts'), stage], { cwd: root, stdio: 'pipe', encoding: 'utf8' });
  const manifests = readdirSync(stage, { withFileTypes: true })
    .filter((d) => d.isDirectory() && existsSync(join(stage, d.name, 'package.json')))
    .map((d) => ({ dir: join(stage, d.name), manifest: JSON.parse(readFileSync(join(stage, d.name, 'package.json'), 'utf8')) as Manifest }))
    .sort((a, b) => a.manifest.name.localeCompare(b.manifest.name));

  const entries: { pkg: string; subpath: string; file: string }[] = [];
  const paths: Record<string, string[]> = {};
  const snapshot: Snapshot = {};
  let subpaths = 0, bins = 0, symbols = 0;

  for (const { dir, manifest } of manifests) {
    const entry: PackageApi = {};
    if (manifest.bin && Object.keys(manifest.bin).length) {
      entry.bin = sortObj(manifest.bin);
      for (const rel of Object.values(entry.bin)) {
        if (!existsSync(resolve(dir, rel))) throw new Error(`Missing packed bin target ${rel} in ${manifest.name}`);
        bins++;
      }
    }
    if (manifest.exports && Object.keys(manifest.exports).length) {
      entry.exports = Object.fromEntries(
        Object.entries(manifest.exports).sort(([a], [b]) => a.localeCompare(b))
          .map(([sub, t]) => [sub, typeof t === 'string' ? t : sortObj(t)]),
      );
      for (const [sub, target] of Object.entries(entry.exports)) {
        subpaths++;
        if (typeof target === 'string') {
          if (!existsSync(resolve(dir, target))) throw new Error(`Missing packed export target ${sub} (${target}) in ${manifest.name}`);
        } else {
          const targets = [target.types, target.default].filter((t): t is string => Boolean(t));
          if (!targets.length) throw new Error(`Missing packed export target ${sub} in ${manifest.name}`);
          for (const t of targets) {
            if (!existsSync(resolve(dir, t))) throw new Error(`Missing packed export target ${sub} (${t}) in ${manifest.name}`);
          }
        }
        const rel = typeof target === 'string' ? target : target.types ?? target.default;
        if (rel && /\.(?:d\.ts|ts|tsx)$/.test(rel)) {
          const abs = resolve(dir, rel);
          entries.push({ pkg: manifest.name, subpath: sub, file: abs });
          paths[sub === '.' ? manifest.name : `${manifest.name}${sub.slice(1)}`] = [abs];
        }
      }
    }
    if (manifest.peerDependencies && Object.keys(manifest.peerDependencies).length) entry.peerDependencies = sortObj(manifest.peerDependencies);
    snapshot[manifest.name] = entry;
  }

  // Resolve through the published map from outside the package, as an installed game does.
  const consumer = join(stage, 'consumer');
  const scope = join(consumer, 'node_modules', '@boardgamecommons');
  mkdirSync(scope, { recursive: true });
  symlinkSync(join(stage, 'tabletop'), join(scope, 'tabletop'), 'junction');
  execFileSync(process.execPath, ['--input-type=module', '-e', `
    import { TICKS, simulate, encode, decode } from '@boardgamecommons/tabletop/physics';
    if (!(TICKS > 0) || typeof simulate !== 'function' || decode(encode({ ticks: 0, frames: [], sounds: [] })).ticks !== 0)
      throw new Error('Packed physics failed to load or round-trip a recording.');
  `], { cwd: consumer });

  // Bundle the packed subpath as a browser consumer would, with React provided by the consumer.
  const announcer = await build({
    stdin: {
      contents: "export * from '@boardgamecommons/presentation/live-announcer';",
      resolveDir: join(stage, 'presentation'),
    },
    bundle: true,
    format: 'esm',
    external: ['react'],
    metafile: true,
    write: false,
  });
  const [output] = Object.values(announcer.metafile.outputs);
  assert.deepEqual(output.imports.map(({ path }) => path), ['react'], 'The packed live-announcer must only import React.');
  assert.equal(Object.keys(announcer.metafile.inputs).length, 2, 'The live-announcer must bundle only its own module.');

  // Expose only declared package dependencies/peers plus Node and peer @types/* inside stage/node_modules,
  // never unrelated root devDependencies like @types/qrcode.
  const stagedNodeModules = join(stage, 'node_modules');
  const stagedTypes = join(stagedNodeModules, '@types');
  mkdirSync(stagedTypes, { recursive: true });
  const linkRootPkg = (name: string) => {
    const src = resolve(root, 'node_modules', name);
    const dst = join(stagedNodeModules, name);
    if (!existsSync(src) || existsSync(dst)) return;
    mkdirSync(resolve(dst, '..'), { recursive: true });
    symlinkSync(src, dst);
  };
  const linkRootType = (name: string) => {
    const src = resolve(root, 'node_modules/@types', name);
    const dst = join(stagedTypes, name);
    if (existsSync(src) && !existsSync(dst)) symlinkSync(src, dst);
  };
  linkRootType('node');
  for (const { manifest } of manifests) {
    for (const dep of [...Object.keys(manifest.dependencies ?? {}), ...Object.keys(manifest.peerDependencies ?? {})]) {
      if (dep.startsWith('@boardgamecommons/')) continue;
      if (dep.startsWith('@types/')) linkRootType(dep.slice('@types/'.length));
      else linkRootPkg(dep);
    }
    for (const dep of Object.keys(manifest.peerDependencies ?? {})) {
      if (!dep.startsWith('@')) linkRootType(dep);
    }
  }

  const tsconfig = join(stage, 'tsconfig.api.json');
  writeFileSync(tsconfig, JSON.stringify({
    extends: resolve(root, 'tsconfig.json'),
    compilerOptions: { baseUrl: root, paths, typeRoots: [stagedTypes], types: ['node'] },
    files: entries.map((e) => e.file), include: [], exclude: [],
  }));

  const tsApi = new API({ cwd: root });
  try {
    const snap = tsApi.updateSnapshot({ openProject: tsconfig });
    const proj = snap.getProject(tsconfig);
    if (!proj) throw new Error('Failed to open TypeScript project for API surface extraction.');
    const diagErrors = proj.program.getSemanticDiagnostics().filter((d) => d.category === DiagnosticCategory.Error);
    if (diagErrors.length) {
      const formatted = diagErrors.map((d) => `${d.fileName ? `${d.fileName}: ` : ''}TS${d.code}: ${d.text}`).join('\n');
      throw new Error(`TypeScript errors while extracting packed API surface:\n${formatted}`);
    }
    for (const { pkg, subpath, file } of entries) {
      const sf = proj.program.getSourceFile(file);
      const modSym = sf ? proj.checker.getSymbolAtLocation(sf) : undefined;
      if (!modSym) throw new Error(`Failed to resolve module exports for ${pkg} (${subpath})`);
      const record: Record<string, string> = {};
      for (const sym of proj.checker.getExportsOfModule(modSym).slice().sort((a, b) => a.name.localeCompare(b.name))) {
        record[sym.name] = describeSymbol(sym, proj.checker, proj.emitter, stage);
        symbols++;
      }
      (snapshot[pkg].symbols ??= {})[subpath] = record;
    }
    snap.dispose();
  } finally {
    tsApi.close();
  }

  const summary = `${manifests.length} packages, ${subpaths} subpaths, ${symbols} symbols, ${bins} bin`;
  if (update) {
    writeFileSync(baselinePath, `${JSON.stringify(snapshot, null, 2)}\n`);
    console.log(`api-surface updated: ${summary}`);
  } else {
    if (!existsSync(baselinePath)) {
      console.error(`Missing API baseline at ${baselinePath}. Run: node scripts/check-api-surface.ts --update`);
      process.exit(1);
    }
    const diffs: string[] = [];
    diffRecords('', JSON.parse(readFileSync(baselinePath, 'utf8')) as Snapshot, snapshot, diffs);
    if (diffs.length) {
      console.error(`API surface mismatch (${diffs.length} change${diffs.length === 1 ? '' : 's'}):\n${diffs.join('\n')}\n\nIf this public API change is intentional, run: node scripts/check-api-surface.ts --update`);
      process.exit(1);
    }
    console.log(`api-surface ok: ${summary}`);
  }
} finally {
  rmSync(stage, { recursive: true, force: true });
}
