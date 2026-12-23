import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createRng } from '@boardgamecommons/core';
import { squareGrid } from '@boardgamecommons/tabletop';
import terraces, { kindOf } from '../src/index.ts';
import type { Move, State } from '../src/index.ts';

const rng = createRng('terraces-test');
const start = (seats = ['s0', 's1']) => terraces.setup({ seats, rng: createRng('setup') });
const apply = (s: State, seat: string, m: unknown) => terraces.applyMove(s, seat, m as Move, rng);
const errorOf = (s: State, seat: string, m: unknown) => {
  const r = apply(s, seat, m);
  return r.ok ? null : r.error;
};
const ok = (s: State, seat: string, m: unknown): State => {
  const r = apply(s, seat, m);
  assert.ok(r.ok, r.ok ? '' : r.error);
  return r.state;
};
/** A state with a hand and board cells chosen by the test. */
const rig = (s: State, seat: string, tiles: string[], cells: [number, number, string][] = []): State => {
  let board = s.board;
  for (const [x, y, k] of cells) board = squareGrid.set(board, x, y, k);
  return { ...s, board, hands: { ...s.hands, [seat]: tiles } };
};

test('setup deals two hidden tiles each, and s0 places first, anywhere', () => {
  const s = start(['s0', 's1', 's2']);
  for (const seat of s.seats) assert.equal(s.hands[seat].length, 2);
  assert.equal(s.bag.cards.length, 40 - 6);
  assert.deepEqual(terraces.activeSeats(s), ['s0']);
  assert.equal(terraces.getLegalMoves(s, 's0').length, 2 * 36);
});

test('after the first tile, a placement must touch one orthogonally', () => {
  let s = start();
  const [a] = s.hands.s0;
  s = ok(s, 's0', { kind: 'place', tile: a, x: 2, y: 2 });
  s = ok(s, 's0', { kind: 'draw' });
  const [b] = s.hands.s1;
  assert.equal(errorOf(s, 's1', { kind: 'place', tile: b, x: 3, y: 3 }), 'Place your tile next to one already on the board.');
  assert.equal(errorOf(s, 's1', { kind: 'place', tile: b, x: 2, y: 2 }), 'That square is taken.');
  assert.equal(errorOf(s, 's1', { kind: 'place', tile: a, x: 2, y: 3 }), 'That tile is not in your hand.');
  const spots = terraces.getLegalMoves(s, 's1').flatMap((m) => (m.kind === 'place' && m.tile === b ? [`${m.x},${m.y}`] : []));
  assert.deepEqual(spots.sort(), ['1,2', '2,1', '2,3', '3,2']);
});

test('a placement scores the size of the same-kind bed it joins', () => {
  // t-0, t-4, t-8 are herbs; t-1 is a bloom.
  assert.equal(kindOf('t-8'), 'herb');
  assert.equal(kindOf('t-1'), 'bloom');
  let s = rig(start(), 's0', ['t-8', 't-1'], [[0, 0, 'herb'], [2, 0, 'herb'], [1, 1, 'bloom']]);
  assert.equal(ok(s, 's0', { kind: 'place', tile: 't-8', x: 1, y: 0 }).scores.s0, 3, 'joins two herbs into a bed of three');
  s = rig(start(), 's0', ['t-1'], [[0, 0, 'herb']]);
  assert.equal(ok(s, 's0', { kind: 'place', tile: 't-1', x: 1, y: 0 }).scores.s0, 1, 'a bloom beside a herb scores 1');
});

test('place reveals nothing; draw is then the only move, reveals to its owner and ends the turn', () => {
  let s = start();
  const r = apply(s, 's0', { kind: 'place', tile: s.hands.s0[0], x: 0, y: 0 });
  assert.ok(r.ok && !r.reveal);
  s = r.state;
  assert.deepEqual(terraces.getLegalMoves(s, 's0'), [{ kind: 'draw' }]);
  assert.equal(errorOf(s, 's0', { kind: 'place', tile: s.hands.s0[0], x: 1, y: 0 }), 'Draw a tile to end your turn.');
  const top = s.bag.cards[0];
  const d = apply(s, 's0', { kind: 'draw' });
  assert.ok(d.ok && d.reveal);
  assert.deepEqual(d.state.hands.s0.sort(), [...s.hands.s0, top].sort());
  assert.deepEqual(terraces.activeSeats(d.state), ['s1']);
  const naming = d.events.filter((e) => JSON.stringify(e).includes(JSON.stringify(top)));
  assert.ok(naming.length > 0);
  for (const e of naming) assert.deepEqual(e.visibleTo, ['s0']);
});

test('with the bag empty, draw still ends the turn and reveals nothing', () => {
  let s: State = { ...start(), bag: { cards: [] } };
  s = ok(s, 's0', { kind: 'place', tile: s.hands.s0[0], x: 0, y: 0 });
  const d = apply(s, 's0', { kind: 'draw' });
  assert.ok(d.ok && !d.reveal);
  assert.equal(d.state.hands.s0.length, 1);
  assert.deepEqual(terraces.activeSeats(d.state), ['s1']);
});

test('the game ends when the board is full; highest score wins and ties share', () => {
  const s = start();
  const filled: State = { ...s, board: { ...s.board, cells: s.board.cells.map(() => 'pond') }, scores: { s0: 5, s1: 5 } };
  assert.deepEqual(terraces.activeSeats(filled), []);
  assert.deepEqual(terraces.outcome(filled)?.winners, ['s0', 's1']);
  assert.deepEqual(terraces.outcome({ ...filled, scores: { s0: 4, s1: 7 } })?.winners, ['s1']);
  assert.equal(terraces.outcome(s), null);
});

test('the game ends when no seat holds a tile', () => {
  const s: State = { ...start(), hands: { s0: [], s1: [] }, bag: { cards: [] } };
  assert.deepEqual(terraces.activeSeats(s), []);
  assert.ok(terraces.outcome(s));
});

test('a view shows your own tiles; other hands and the bag are counts only', () => {
  const s = start(['s0', 's1', 's2']);
  for (const viewer of ['s0', 's1', 's2', null]) {
    const raw = JSON.stringify(terraces.projectView(s, viewer));
    const secrets = terraces.secretsFor!(s, viewer);
    assert.equal(secrets.length, 34 + (viewer === null ? 6 : 4));
    for (const id of secrets) assert.ok(!raw.includes(JSON.stringify(id)), `${id} leaked to ${viewer}`);
  }
  const v = terraces.projectView(s, 's1');
  assert.deepEqual(v.hand.map((h: { tile: string }) => h.tile), s.hands.s1);
  assert.deepEqual(v.handSizes, { s0: 2, s1: 2, s2: 2 });
  assert.equal(v.bag, 34);
});

test('malformed moves are refused with a reason, never thrown', () => {
  const s = start();
  const bad = [null, 42, 'x', {}, { kind: 'place' }, { kind: 'place', tile: 7, x: 'a', y: null }, { kind: 'place', tile: s.hands.s0[0], x: 99, y: 0 }, { kind: 'draw' }];
  for (const m of bad) assert.ok((errorOf(s, 's0', m) ?? '').length > 8, JSON.stringify(m));
  assert.equal(errorOf(s, 's1', { kind: 'draw' }), 'It is not your turn yet.');
});

test('the hard bot takes a three-tile bed over a lone tile, and the bot is deterministic for an rng seed', () => {
  const s = rig(start(), 's0', ['t-8', 't-1'], [[0, 0, 'herb'], [2, 0, 'herb'], [4, 4, 'bloom']]);
  assert.deepEqual(terraces.computeBotMove(s, 's0', createRng('b'), 'hard'), { kind: 'place', tile: 't-8', x: 1, y: 0 });
  const t = start();
  assert.deepEqual(terraces.computeBotMove(t, 's0', createRng('same')), terraces.computeBotMove(t, 's0', createRng('same')));
});

test('each length has its own board and enough tiles to fill it, and every one ends with a full board', () => {
  for (const [length, size, tiles] of [['short', 5, 28], ['standard', 6, 40], ['long', 7, 56]] as const)
    for (const seats of [['s0', 's1'], ['s0', 's1', 's2', 's3']]) {
      const rng = createRng(`length-${length}`);
      let s = terraces.setup({ seats, rng, options: { length } });
      assert.equal(s.board.cells.length, size * size);
      const all = [...s.bag.cards, ...seats.flatMap((x) => s.hands[x])];
      assert.equal(all.length, tiles);
      for (const kind of ['herb', 'bloom', 'vine', 'pond']) assert.equal(all.filter((t) => kindOf(t) === kind).length, tiles / 4);
      for (let i = 0; !terraces.outcome(s); i++) {
        const seat = terraces.activeSeats(s)[0];
        const res = terraces.applyMove(s, seat, terraces.computeBotMove(s, seat, rng, i % 2 ? 'hard' : 'easy'), rng);
        assert.ok(res.ok);
        s = res.state;
      }
      assert.ok(s.board.cells.every((c) => c !== null), `${length} with ${seats.length} players fills the board`);
    }
});
