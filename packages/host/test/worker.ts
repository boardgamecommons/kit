// Bundles a host Worker for Miniflare the way wrangler does: the code as one module, and its .wasm beside it.
import { readFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { build } from 'esbuild';

const dir = resolve(import.meta.dirname, '..');

export async function workerModules(entry: string) {
  const { outputFiles } = await build({ entryPoints: [join(dir, entry)], bundle: true, write: false, format: 'esm', platform: 'browser', target: 'es2022', external: ['cloudflare:workers', 'node:*', '*.wasm'], logLevel: 'silent' });
  return {
    modulesRoot: dir,
    modules: [
      { type: 'ESModule' as const, path: join(dir, 'worker.js'), contents: outputFiles[0].text },
      { type: 'CompiledWasm' as const, path: join(dir, 'quickjs-metered.wasm'), contents: readFileSync(join(dir, 'src/quickjs-metered.wasm')) },
    ],
  };
}
