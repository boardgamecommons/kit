// The board size option: every size plays by the same rules and fits the same table.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createRng, frameFor, hostOf, startMatch, type Frame, type Game } from '@boardgamecommons/core';
import hex from '../src/index.ts';
import { loadModel } from './load-model.ts';

const { model, coord } = await loadModel();
const seats = ['s0', 's1'];
const rng = createRng('size');

for (const size of [7, 9, 11, 13]) {
  test(`${size}×${size}: edges, swap and a win are where the size puts them`, () => {
    let s: any = hex.setup({ seats, rng, options: { size } });
    assert.equal(hex.getLegalMoves(s, 's0').length, size * size);
    const go = (seat: string, move: any) => {
      const res = hex.applyMove(s, seat, move, rng) as any;
      assert.ok(res.ok, res.error);
      s = res.state;
    };
    assert.equal((hex.applyMove(s, 's0', { kind: 'place', q: size, r: 0 }, rng) as any).error, 'That cell is off the board.');
    go('s0', { kind: 'place', q: size - 1, r: 1 });
    go('s1', { kind: 'swap' });
    assert.equal(s.board.cells[(size - 1) * size + 1], 's1', 'the opening stone is mirrored across the long diagonal');
    for (let r = 0; r < size; r++) {
      go('s0', { kind: 'place', q: 3, r });
      if (r < size - 1) go('s1', { kind: 'place', q: 5, r });
    }
    assert.deepEqual(hex.outcome(s), { winners: ['s0'] });
  });

  for (const narrow of [false, true])
    test(`${size}×${size} fits ${narrow ? 'a phone' : 'a wide table'}, clear of the players`, () => {
      const view = hex.projectView(hex.setup({ seats, rng, options: { size } }), 's0');
      const frame = { view, seats, seat: 's0', activeSeats: ['s0'], legalMoves: hex.getLegalMoves(view, 's0'), log: [], bots: [], seatNames: { s1: 'Alex' }, outcome: null, seq: 0 } as unknown as Frame;
      const scene = model({ frame, pending: null }, narrow);
      const cells = scene.items.filter((i: any) => i.kind === 'cell');
      assert.equal(cells.length, size * size);
      for (const i of scene.items) assert.ok(i.x >= 0 && i.y >= 0 && i.x + i.w <= scene.width && i.y + i.h <= scene.height, `${i.id} is on the table`);
      const plates = scene.items.filter((i: any) => i.kind === 'seat');
      const centre = (c: any) => [c.x + c.w / 2, c.y + c.h / 2];
      for (const p of plates) for (const c of cells) {
        const [x, y] = centre(c);
        const [dx, dy] = [Math.max(p.x - x, 0, x - p.x - p.w), Math.max(p.y - y, 0, y - p.y - p.h)];
        assert.ok(Math.hypot(dx, dy) > scene.radius * 0.8, `${c.id} is clear of ${p.id}`);
      }
      // A name of ten letters shows whole; a longer one ends in an ellipsis, never as its first few letters alone.
      const name = scene.labels.find((l: any) => l.id === 'name:1');
      assert.ok(name.fit >= 10 * 0.56 * name.size && name.short === undefined);
      assert.match(cells.at(-1).label, new RegExp(`Hex ${'GIKM'[(size - 7) / 2]}${size},`));
      assert.equal(coord(size - 1, 0), `${'GIKM'[(size - 7) / 2]}1`);
    });
}

test('your heap of stones stands clear of your figure on every size of board', async () => {
  const host = hostOf(hex as unknown as Game);
  for (const size of [7, 9, 11, 13])
    for (const narrow of [false, true]) {
      const frame = await frameFor(host, await startMatch(host, { version: 'test', seats: ['s0', 's1'], bots: [], seed: 'heap', options: { size } }), 's0');
      const scene: any = model({ t: 'frame', frame, pending: null }, narrow);
      assert.equal(scene.n, size);
      const figure = scene.figures.find((g: { seat: string }) => g.seat === 's0');
      const right = Math.max(...scene.items.filter((i: { id: string }) => i.id === 'supply' || i.id.startsWith('heap:')).map((i: { x: number; w: number }) => i.x + i.w));
      // The figure's round base is 96 of the 140 its drawing is wide.
      assert.ok(right <= figure.x - (figure.size * 48) / 140, `${size}${narrow ? ' on a phone' : ''}: the heap ends at ${right}`);
    }
});
