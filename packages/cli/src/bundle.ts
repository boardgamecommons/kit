// Turns a game package directory into the files a version is made of:
//   rules.js     one script for the sandbox; evaluating it sets globalThis.__bgc(op, argsJson)
//   ui/**        the game-frame UI: ui/main.ts (and the .tsx and audio it imports) bundled to ui/main.js (and its lazy chunks), other files copied
//   assets/**    copied as-is (card images and the like)
//   bgc.json
import { manifestProblem } from '@boardgamecommons/core';
import { build } from 'esbuild';
import { existsSync, readdirSync, readFileSync, statSync } from 'node:fs';
import { dirname, join, relative, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

// Games may live outside the repo (a creator's folder), so the Kit packages resolve to the copies this CLI uses.
const alias = {
  '@boardgamecommons/core': fileURLToPath(import.meta.resolve('@boardgamecommons/core')),
  '@boardgamecommons/tabletop': fileURLToPath(import.meta.resolve('@boardgamecommons/tabletop')),
};

export interface Manifest {
  id: string;
  name: string;
  version: string;
  rules: string;
  ui?: string;
  ai: { art: string; audio: string; text: string; code: string };
}

export function readManifest(dir: string): Manifest {
  const file = join(dir, 'bgc.json');
  if (!existsSync(file)) throw new Error(`No bgc.json in ${dir}.`);
  const m = JSON.parse(readFileSync(file, 'utf8'));
  if (typeof m.id !== 'string' || !/^[a-z0-9][a-z0-9-]{0,62}$/.test(m.id)) throw new Error('bgc.json: "id" must be lower-case letters, digits and dashes.');
  if (typeof m.version !== 'string' || !/^\d+\.\d+\.\d+$/.test(m.version)) throw new Error('bgc.json: "version" must look like 1.0.0.');
  if (typeof m.rules !== 'string' || !existsSync(join(dir, m.rules))) throw new Error('bgc.json: "rules" must name the rules entry file.');
  if (typeof m.name !== 'string' || !m.name.trim()) throw new Error('bgc.json: "name" is required.');
  const problem = manifestProblem(m);
  if (problem) throw new Error(problem);
  return m;
}

// The frame CSP has no media-src or connect-src, so audio reaches Howler only as data: URIs inside ui/main.js.
const AUDIO = ['.wav', '.mp3', '.ogg', '.webm'];

const walk = (dir: string): string[] =>
  readdirSync(dir).flatMap((f) => (statSync(join(dir, f)).isDirectory() ? walk(join(dir, f)) : [join(dir, f)]));

export async function bundleGame(dir: string): Promise<{ manifest: Manifest; files: Record<string, Uint8Array> }> {
  dir = resolve(dir);
  const manifest = readManifest(dir);
  const files: Record<string, Uint8Array> = { 'bgc.json': readFileSync(join(dir, 'bgc.json')) };
  const rules = await build({
    stdin: {
      contents: `import game from ${JSON.stringify(join(dir, manifest.rules).replaceAll('\\', '/'))};
import { callGame } from '@boardgamecommons/core';
globalThis.__bgc = (op, a) => JSON.stringify(callGame(game, op, JSON.parse(a)));`,
      resolveDir: dir,
      loader: 'ts',
    },
    bundle: true,
    write: false,
    format: 'iife',
    platform: 'neutral',
    target: 'es2020',
    alias,
    // The tabletop CSV importer loads node:fs lazily; it never runs in the sandbox, which has no Node built-ins.
    external: ['node:*'],
    legalComments: 'none',
    logLevel: 'silent',
  });
  files['rules.js'] = rules.outputFiles[0].contents;

  if (manifest.ui) {
    const uiDir = dirname(join(dir, manifest.ui));
    for (const f of walk(uiDir)) {
      const rel = `ui/${relative(uiDir, f).replaceAll('\\', '/')}`;
      if (['.ts', '.tsx', ...AUDIO].some((x) => f.endsWith(x))) continue;
      files[rel] = readFileSync(f);
    }
    const entry = join(uiDir, 'main.ts');
    if (existsSync(entry)) {
      // A page that loads main.js as a module gets ES modules split at each import(), so PixiJS arrives only when
      // the stage asks for it; a classic <script> page (games made before Kit 0.2) keeps one script.
      const page = join(uiDir, 'index.html');
      const modules = existsSync(page) && /<script[^>]*type=["']?module/.test(readFileSync(page, 'utf8'));
      const ui = await build({
        entryPoints: [entry],
        bundle: true,
        write: false,
        outdir: uiDir,
        entryNames: '[name]',
        chunkNames: 'chunk-[hash]',
        splitting: modules,
        format: modules ? 'esm' : 'iife',
        platform: 'browser',
        target: 'es2022',
        minify: true,
        jsx: 'automatic',
        define: { 'process.env.NODE_ENV': '"production"' },
        loader: Object.fromEntries(AUDIO.map((x) => [x, 'dataurl' as const])),
        alias,
        legalComments: 'none',
        logLevel: 'silent',
      });
      for (const f of ui.outputFiles) files[`ui/${relative(uiDir, f.path).replaceAll('\\', '/')}`] = f.contents;
    }
  }
  const assets = join(dir, 'assets');
  if (existsSync(assets)) for (const f of walk(assets)) files[`assets/${relative(assets, f).replaceAll('\\', '/')}`] = readFileSync(f);
  return { manifest, files };
}
