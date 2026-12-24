// Reversi's rules against known answers: the number of ways the first moves can go, the shortest game, and a player passed over.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createRng, type Game } from '@boardgamecommons/core';
import { after, flips, openSquares, type Cells, type Side } from '../src/board.ts';
import rules, { type State } from '../src/index.ts';

const game = rules as unknown as Game<any, any, any>;
const seats = ['s0', 's1'];
const rng = createRng('reversi-test');
const start = (): State => game.setup({ seats, rng });
const at = (rows: string, toMove = 's0'): State => ({ ...start(), board: { w: 8, h: 8, cells: Array.from(rows.replace(/\s/g, ''), (c) => (c === 'X' ? 's0' : c === 'O' ? 's1' : null)) }, toMove });
const place = (m: string) => ({ kind: 'place', x: m.charCodeAt(0) - 97, y: Number(m[1]) - 1 });
const go = (s: State, m: string) => game.applyMove(s, s.toMove!, place(m), rng) as any;
const play = (s: State, moves: string): State => {
  for (const m of moves.match(/[a-h][1-8]/g)!) {
    const res = go(s, m);
    assert.ok(res.ok, `${m}: ${res.error}`);
    s = res.state;
  }
  return s;
};

test('the first six moves can go in as many ways as is known', () => {
  const ways = (cells: Cells, side: Side, depth: number): number =>
    depth === 0 ? 1 : openSquares(cells, side).reduce((n, i) => n + ways(after(cells, i, side, flips(cells, i, side)), (3 - side) as Side, depth - 1), 0);
  const cells = Int8Array.from(start().board.cells, (c) => (c === 's0' ? 1 : c ? 2 : 0));
  assert.deepEqual([1, 2, 3, 4, 5, 6].map((d) => ways(cells, 1, d)), [4, 12, 56, 244, 1396, 8200]);
});

test('Black starts, with d3, c4, f5 and e6 to choose from', () => {
  const s = start();
  assert.equal(s.toMove, 's0');
  assert.deepEqual(game.getLegalMoves(s, 's0'), ['d3', 'c4', 'f5', 'e6'].map(place));
  assert.deepEqual(game.getLegalMoves(s, 's1'), []);
});

test('the shortest known game: Black wins 13 to 0 in nine moves, and the empty squares count for nobody', () => {
  const s = play(start(), 'e6f4e3f6g5d6e7f5c5');
  assert.equal(s.toMove, null);
  assert.deepEqual(game.outcome(s), { winners: ['s0'], scores: { s0: 13, s1: 0 } });
  assert.deepEqual(game.activeSeats(s), []);
});

test('one disc turns lines in every direction, and stops at the first of its own', () => {
  const s = at(`X..X..X.
                .O.O.O..
                ..OOO...
                XOO.OOOX
                ..OOO...
                .O.O.O..
                X..X..X.
                ........`);
  const res = go(s, 'd4');
  assert.ok(res.ok);
  assert.equal(res.events[0].turned, 2 * 8 + 1);
});

test('a player with nowhere to play is passed over, and the log says so', () => {
  const s = at(`.OX.....
                ........
                ........
                ........
                ........
                ........
                ........
                XXXXXXO.`);
  const res = go(s, 'a1');
  assert.equal(res.state.toMove, 's0', 'White has no move, so Black goes again');
  assert.deepEqual(res.events.at(-1), { type: 'skipped', seat: 's1' });
  const last = go(res.state, 'h8');
  assert.equal(last.state.toMove, null);
  assert.equal(last.events.at(-1).type, 'ended');
});

test('a level score is shared', () => {
  const s = at(`XXXXXXXX
                XXXXXXXX
                XXXXXXXX
                XXXXXXXX
                OOOOOOOO
                OOOOOOOO
                OOOOOOOO
                OOOOOOOO`);
  assert.deepEqual(game.outcome({ ...s, toMove: null } as any), { winners: ['s0', 's1'], scores: { s0: 32, s1: 32 } });
});

test('a refusal says why', () => {
  const s = start();
  const why = (m: any, seat = 's0') => (game.applyMove(s, seat, m, rng) as any).error;
  assert.equal(why(place('d4')), 'That square is taken.');
  assert.equal(why(place('a1')), 'A disc there would turn nothing over.');
  assert.equal(why({ kind: 'place', x: 8, y: 0 }), 'That square is not on the board.');
  assert.equal(why(place('d3'), 's1'), 'It is not your turn yet.');
  assert.equal(why(null), 'Place a disc on an empty square.');
});
