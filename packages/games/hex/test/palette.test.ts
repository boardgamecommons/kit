// Hex may not lean on colour: the two sides also differ in shape, on the stones and on the rails they join, and every pair that must be told apart
// keeps WCAG 2.2's contrast on the table and in both High Contrast themes. art.ts paints both renderers from these same values.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { join } from 'node:path';
import { build } from 'esbuild';

async function loadModel() {
  const res = await build({
    entryPoints: [join(import.meta.dirname, '../ui/model.ts')],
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

const luminance = (hex: string) => {
  const [r, g, b] = [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16) / 255).map((c) => (c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4));
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
};
const contrast = (a: string, b: string) => {
  const [hi, lo] = [luminance(a), luminance(b)].sort((x, y) => y - x);
  return (hi + 0.05) / (lo + 0.05);
};

test('stones, rails and marks keep their contrast on the table and in High Contrast, light and dark', async () => {
  const { COLOURS } = await loadModel();
  for (const [name, c] of Object.entries(COLOURS) as [string, { board: string; cell: string; stone: string[]; ink: string }][]) {
    for (const stone of c.stone) {
      assert.ok(contrast(stone, c.board) >= 3, `${name}: rail ${stone} on the board is ${contrast(stone, c.board).toFixed(2)}:1`);
      assert.ok(contrast(stone, c.cell) >= 3, `${name}: stone ${stone} on a cell is ${contrast(stone, c.cell).toFixed(2)}:1`);
      assert.ok(contrast(c.ink, stone) >= 3, `${name}: the mark on ${stone} is ${contrast(c.ink, stone).toFixed(2)}:1`);
    }
  }
});

test('all four rails carry their owner\'s shape, three marks each', async () => {
  const { railMarkers } = await loadModel();
  const marks = railMarkers(11) as { owner: number; edge: string; q: number; r: number }[];
  for (const [owner, edges] of [[0, ['top', 'bottom']], [1, ['left', 'right']]] as const)
    for (const edge of edges) assert.equal(marks.filter((m) => m.owner === owner && m.edge === edge).length, 3, `${edge} rail`);
  assert.ok(marks.every((m) => m.q >= 0 && m.r >= 0 && m.q < 11 && m.r < 11));
});
