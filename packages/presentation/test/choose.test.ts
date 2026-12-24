import { test } from 'node:test';
import assert from 'node:assert/strict';
import { choose, unreachableMoves } from '../src/choose.ts';

type Move = { lamp: string; to: string; face: number };
const legal: Move[] = [
  { lamp: 'a', to: '1', face: 0 },
  { lamp: 'a', to: '1', face: 1 },
  { lamp: 'a', to: '2', face: 1 },
  { lamp: 'b', to: '3', face: 2 },
];
const at = (seq: number, pending: Move | null = null) => ({ frame: { seq, legalMoves: legal }, pending });
const pick = (msg: ReturnType<typeof at>, local: string | null) => choose<Move>(msg, local, ['lamp', 'to', 'face']);

test('each tap narrows the legal moves, and the last one is the move', () => {
  let c = pick(at(1), null);
  assert.deepEqual([c.picked, c.field], [{}, 'lamp']);
  assert.equal(c.tap('lamp', 'a').move, undefined, 'a lamp is not a move yet');
  c = pick(at(1), c.tap('lamp', 'a').select!);
  assert.deepEqual([c.picked, c.field], [{ lamp: 'a' }, 'to']);
  assert.deepEqual(c.tap('to', '3'), {}, 'that square belongs to the other lamp');
  c = pick(at(1), c.tap('to', '1').select!);
  const last = c.tap('face', 1);
  assert.deepEqual([last.move, last.moveIndex], [legal[1], 1]);
});

test('settle proposes a whole move early, and the last field may still be changed', () => {
  let c = pick(at(1), pick(at(1), null).tap('lamp', 'a').select!);
  const early = c.tap('to', '1', (left) => left.find((m) => m.face === 1));
  assert.equal(early.moveIndex, 1);
  c = pick(at(1, legal[1]), early.select!);
  assert.deepEqual([c.whole, c.field, c.picked], [true, 'face', legal[1]]);
  assert.equal(c.tap('face', 0).moveIndex, 0);
  assert.equal(c.tap('face', 1).selected, true);
});

test('settle can only propose a legal move that is left', () => {
  const c = pick(at(1), pick(at(1), null).tap('lamp', 'a').select!);
  assert.equal(c.tap('to', '1', (left) => ({ ...left[0] })).moveIndex, 0, 'a copy counts as the move it copies');
  assert.equal(c.tap('to', '1', () => legal[3]).move, undefined, 'a move of the other lamp is no answer');
});

test('taking a proposal back keeps the piece in hand and asks for the rest again', () => {
  const c = pick(at(1), pick(at(1), null).tap('lamp', 'a').select!);
  const early = c.tap('to', '1', (left) => left[0]);
  assert.deepEqual(pick(at(1), early.select!).picked, { lamp: 'a' });
  const face = pick(at(1, legal[0]), early.select!).tap('face', 1);
  assert.deepEqual(pick(at(1), face.select!).picked, { lamp: 'a' });
});

test('a choice does not outlive its turn, and other local values are left alone', () => {
  const { select } = pick(at(1), null).tap('lamp', 'a');
  assert.deepEqual(pick(at(2), select!).picked, {});
  assert.deepEqual(pick(at(1), 'some other choice').picked, {});
});

test('a choice survives a rival choosing at the same time when the game names the turn', () => {
  const round = (seq: number, turn: number, local: string | null) => choose<Move>(at(seq), local, ['lamp', 'to', 'face'], turn);
  const held = round(1, 0, null).tap('lamp', 'a').select!;
  assert.deepEqual(round(2, 0, held).picked, { lamp: 'a' }, 'the table moved on, the round did not');
  assert.deepEqual(round(3, 1, held).picked, {}, 'a new round starts empty-handed');
  assert.deepEqual(pick(at(2), pick(at(1), null).tap('lamp', 'a').select!).picked, {}, 'without a turn, any move at the table clears it');
});

test('a settled move may name its fields in any order', () => {
  const c = pick(at(1), pick(at(1), null).tap('lamp', 'a').select!);
  assert.equal(c.tap('to', '1', () => ({ face: 1, to: '1', lamp: 'a' })).moveIndex, 1);
});

test('coverage follows local choices through cycles and checks the actual move', () => {
  const missing = unreachableMoves(legal, local => [
    { select: local ? 'back' : 'next' },
    { moveIndex: 0, move: legal[0] },
    { moveIndex: 1, move: legal[2] },
    ...(local === 'next' ? [{ moveIndex: 3, move: legal[3] }] : []),
  ]);
  assert.deepEqual(missing, [legal[1], legal[2]]);
});
