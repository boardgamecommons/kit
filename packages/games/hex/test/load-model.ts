// A file from a game's ui/, bundled for Node: importing the shared table UI needs a bundler.
import { join } from 'node:path';
import { build } from 'esbuild';

export const loadModel = () => loadUi(join(import.meta.dirname, '../ui/model.ts'));

export async function loadUi(file: string) {
  const res = await build({
    entryPoints: [file],
    bundle: true,
    format: 'esm',
    platform: 'node',
    jsx: 'automatic',
    write: false,
    loader: { '.css': 'empty', '.wav': 'dataurl' },
    outdir: 'out',
    external: ['react', 'react-dom', 'react/jsx-runtime', 'pixi.js', '@dnd-kit/core', '@base-ui/react', 'howler', 'motion'],
    // The bundle is imported from memory, so what stays outside it is resolved from here.
    plugins: [{ name: 'absolute', setup: (b) => b.onResolve({ filter: /^(react|react-dom|react-dom\/client|react\/jsx-runtime|pixi\.js.*|@dnd-kit\/core|howler)$/ }, (a) => ({ path: import.meta.resolve(a.path), external: true })) }],
  });
  return import(`data:text/javascript;base64,${Buffer.from(res.outputFiles.find((f) => f.path.endsWith('.js'))!.contents).toString('base64')}`);
}
