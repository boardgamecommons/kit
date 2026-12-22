// The README says one changed line of Crosslight's rules carries through to the preview, the button, the screen reader and the bot. This makes
// that change and asks each of them.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { build } from 'esbuild';
import { admit, hostOf, type Frame, type ToGame } from '@boardgamecommons/core';
import type * as Rules from '../templates/grid/src/index.ts';
import type * as Model from '../templates/grid/ui/model.ts';

const root = resolve(import.meta.dirname, '../../..');

/** Crosslight's rules and its table model, with `edit` made to the rules file. */
async function crosslight(file: string, edit: (rules: string) => string): Promise<typeof Rules & typeof Model> {
  const rules = join(root, file);
  const { outputFiles } = await build({
    stdin: { contents: `export * from './src/index.ts'; export { default } from './src/index.ts'; export * from './ui/model.ts';`, resolveDir: join(rules, '../..') },
    bundle: true,
    format: 'esm',
    write: false,
    loader: { '.css': 'empty', '.wav': 'dataurl' },
    plugins: [{ name: 'edit', setup: (b) => b.onLoad({ filter: /grid\/src\/index\.ts$/ }, () => ({ contents: edit(readFileSync(rules, 'utf8')), loader: 'ts', resolveDir: join(rules, '..') })) }],
  });
  return import(`data:text/javascript;base64,${Buffer.from(outputFiles[0].contents).toString('base64')}`);
}

test("the README's one-rule change does what its picture shows", async () => {
  const [, file, was, now] = readFileSync(join(root, 'README.md'), 'utf8').match(/```diff (\S+)\n-(.+)\n\+(.+)\n```/)!;
  const before = await crosslight(file, (r) => (assert.equal(r.split(was).length, 2, 'the line is there to change'), r));
  const after = await crosslight(file, (r) => r.replace(was, now));

  const lamp = (id: string, seat: string, x: number, y: number, face: number) => ({ id, seat, x, y, face });
  const lamps = [lamp('back', 's0', 0, 6, 0), lamp('front', 's0', 2, 4, 0), lamp('spare', 's0', 5, 6, 0), lamp('rival', 's1', 2, 0, 2), lamp('b2', 's1', 1, 0, 2), lamp('b3', 's1', 6, 1, 3)];
  const state = { seats: ['s0', 's1'], turn: 0, moves: 0, lamps };
  const move = { lamp: 'back', to: '2,6', face: 0 };
  const see = (game: typeof before) => {
    const legalMoves = game.default.getLegalMoves(state, 's0');
    const frame = { seq: 0, seat: 's0', seats: state.seats, activeSeats: ['s0'], legalMoves, view: state, outcome: null, log: [], bots: [] } as unknown as Frame;
    const scene = game.model({ t: 'frame', frame, pending: move } as ToGame, false, null);
    const up = scene.items.find((i) => i.id === 'turn:0')!;
    return { out: game.play(lamps, move).out.map((l) => l.id), lit: up.preview!.light!.length, value: up.preview!.value, says: up.label, button: scene.confirmLabel };
  };
  assert.deepEqual(see(before), { out: [], lit: 2, value: undefined, says: 'Face up', button: 'C1 ↑' });
  assert.deepEqual(see(after), { out: ['rival'], lit: 6, value: '+1', says: 'Face up, puts out 1', button: 'C1 ↑ · 1 out' });
  assert.deepEqual(after.default.computeBotMove!(state, 's0', { next: () => 0 } as never), move, 'the bot finds it too');
  assert.deepEqual((await admit(hostOf(after.default), ['s0', 's1'], { matches: 3 })).problems, []);
});
