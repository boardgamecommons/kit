// Turns a game package directory into the files a version is made of:
//   rules.js     one script for the sandbox; evaluating it sets globalThis.__bgc(op, argsJson)
//   ui/**        the game-frame UI: ui/main.ts (and the .tsx and audio it imports) bundled to ui/main.js (and its lazy chunks), with each .webp it
//                imports as a file beside it, other files copied
//   assets/**    copied as-is (card images and the like), and the game's tutorial.json, so it comes with the files a device keeps
//   bgc.json
import { HOST_PROTOCOL_VERSIONS, TUTORIAL_FILE, manifestProblem } from '@boardgamecommons/core';
import { build } from 'esbuild';
import { existsSync, readdirSync, readFileSync, statSync } from 'node:fs';
import { dirname, join, relative, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

// Games may live outside the repo (a creator's folder), so the Kit packages resolve to the copies this CLI uses.
const alias = {
  '@boardgamecommons/core': fileURLToPath(import.meta.resolve('@boardgamecommons/core')),
  '@boardgamecommons/tabletop': fileURLToPath(import.meta.resolve('@boardgamecommons/tabletop')),
  '@boardgamecommons/tabletop/physics': fileURLToPath(import.meta.resolve('@boardgamecommons/tabletop/physics')),
};

export interface Manifest {
  id: string;
  name: string;
  version: string;
  rules: string;
  ui?: string;
  ai: { art: string; audio: string; text: string; code: string };
  // Fields added since Kit 0.1.0 are optional with defaults, so a newer bgc reads an older bgc.json (ticket 66).
  /** The Host protocol the game's frame speaks (ticket 59); bundling fills in the Kit's when it is left out. */
  hostProtocol?: number;
  /** The game's SPDX licence and its assets' (ticket 64); a hosted host refuses ones outside ADR 0006 (c). */
  licence?: string;
  assetLicences?: string[];
  /** The game's bots honour `difficulty`, so a table may offer easy, normal and hard. */
  botDifficulty?: boolean;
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
  if (m.hostProtocol !== undefined && !(Number.isInteger(m.hostProtocol) && m.hostProtocol > 0)) throw new Error('bgc.json: "hostProtocol" must be a whole number, such as 1.');
  if (m.licence !== undefined && typeof m.licence !== 'string') throw new Error('bgc.json: "licence" must be an SPDX id, such as "MIT".');
  if (m.assetLicences !== undefined && !(Array.isArray(m.assetLicences) && m.assetLicences.every((l: unknown) => typeof l === 'string')))
    throw new Error('bgc.json: "assetLicences" must list SPDX ids, such as ["CC0-1.0"].');
  return m;
}

// The frame CSP has no media-src or connect-src, so audio reaches Howler only as data: URIs inside ui/main.js.
const AUDIO = ['.wav', '.mp3', '.ogg', '.webm'];
// A picture is a file of its own: an <img> may load it, and the first download doesn't wait for it.

const walk = (dir: string): string[] =>
  readdirSync(dir).flatMap((f) => (statSync(join(dir, f)).isDirectory() ? walk(join(dir, f)) : [join(dir, f)]));

export async function bundleGame(dir: string): Promise<{ manifest: Manifest; files: Record<string, Uint8Array> }> {
  dir = resolve(dir);
  // A bgc.json that names no Host protocol is published with the newest this Kit's frame code speaks (ticket 59).
  const manifest = { ...readManifest(dir) };
  manifest.hostProtocol ??= Math.max(...HOST_PROTOCOL_VERSIONS);
  const files: Record<string, Uint8Array> = { 'bgc.json': new TextEncoder().encode(`${JSON.stringify(manifest, null, 2)}\n`) };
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
        assetNames: '[name]-[hash]',
        loader: { ...Object.fromEntries(AUDIO.map((x) => [x, 'dataurl' as const])), '.webp': 'file' },
        alias,
        legalComments: 'none',
        logLevel: 'silent',
      });
      for (const f of ui.outputFiles) files[`ui/${relative(uiDir, f.path).replaceAll('\\', '/')}`] = f.contents;
    }
  }
  const assets = join(dir, 'assets');
  if (existsSync(assets)) for (const f of walk(assets)) files[`assets/${relative(assets, f).replaceAll('\\', '/')}`] = readFileSync(f);
  const tutorial = join(dir, 'tutorial.json');
  if (existsSync(tutorial)) files[TUTORIAL_FILE] = readFileSync(tutorial);
  return { manifest, files };
}

/** Resolve the rules import graph only. esbuild rewrites global references, ignoring comments and shadowed names. */
export async function checkRulesRandomness(dir: string) {
  const result = await build({
    entryPoints: [resolve(dir, readManifest(dir).rules)],
    bundle: true, write: false, format: 'esm', platform: 'neutral', external: ['node:*'], alias,
    define: { 'Math.random': '__bgcForbiddenRandom', 'Date.now': '__bgcForbiddenClock' },
  });
  const code = result.outputFiles[0].text;
  for (const [marker, api] of [['__bgcForbiddenRandom', 'Math.random'], ['__bgcForbiddenClock', 'Date.now']]) {
    if (code.includes(marker)) throw new Error(`Rules use ${api}. Use the seeded rng or a turn counter.`);
  }
}
