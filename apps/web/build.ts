// Builds the platform shell into apps/web/dist (served by packages/runtime at the shell origin) and the
// generic game UI into dist/generic-game (served at the sandbox origin for games without a UI of their own).
// Usage: node apps/web/build.ts
import { build, transform } from 'esbuild';
import { mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { TOKENS_CSS } from '@boardgamecommons/core';

const here = import.meta.dirname;
const src = join(here, 'src');
const dist = join(here, 'dist');
const common = { bundle: true, minify: true, target: 'es2022', legalComments: 'none', logLevel: 'warning', define: { 'process.env.NODE_ENV': '"production"' } } as const;

rmSync(dist, { recursive: true, force: true });
mkdirSync(join(dist, 'generic-game'), { recursive: true });

await build({ ...common, entryPoints: { app: join(src, 'main.tsx') }, outdir: dist, format: 'esm', jsx: 'automatic' });
const css = await transform(TOKENS_CSS + readFileSync(join(src, 'app.css'), 'utf8'), { loader: 'css', minify: true });
writeFileSync(join(dist, 'app.css'), css.code);
// The empty data: icon stops browsers asking for a /favicon.ico the shell does not have, and logging its 404.
writeFileSync(
  join(dist, 'index.html'),
  '<!doctype html><html lang="en-AU"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1">' +
    '<title>Board Game Commons</title><link rel="icon" href="data:,"><link rel="stylesheet" href="/app.css"><script type="module" src="/app.js"></script></head>' +
    '<body><div id="root"></div></body></html>',
);

// The frame CSP allows scripts only from the sandbox origin, so the script is a file next to the page.
await build({ ...common, entryPoints: [join(src, 'generic-game/main.ts')], outfile: join(dist, 'generic-game/main.js'), format: 'iife' });
writeFileSync(
  join(dist, 'generic-game/index.html'),
  '<!doctype html><html lang="en-AU"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1">' +
    '<title>Game board</title><script src="main.js" defer></script></head><body><main id="game"><p>Loading the game…</p></main></body></html>',
);
console.log(`built ${dist}`);
