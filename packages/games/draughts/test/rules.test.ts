// The draughts rules against known answers: how many ways the first moves can go on both boards, the examples in the official
// international rules, and what sets the English game apart.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createRng, type Game } from '@boardgamecommons/core';
import { after, BOARDS, cellsOf, opening, plays, QUIET, type Board, type Cells, type Rules, type Side } from '../src/board.ts';
import rules, { type State } from '../src/index.ts';

const game = rules as unknown as Game<any, any, any>;
const rng = createRng('draughts-test');
const start = (kind: Rules = 'english'): State => game.setup({ seats: ['s0', 's1'], rng, options: { rules: kind } });

/** A position as players write it down: who moves, then each side's squares, with K before a king's. */
function at(kind: Rules, fen: string): State {
  const s = start(kind);
  const [turn, ...sides] = fen.split(':');
  const board: State['board'] = s.board.map(() => null);
  for (const side of sides)
    for (const man of side.slice(1).split(',')) {
      const square = Number(man.replace('K', ''));
      board[square - 1] = `${man[0] === 'K' ? side[0] : side[0].toLowerCase()}${square}`;
    }
  return { ...s, board, toMove: s.sides[turn === 'B' ? 0 : 1], history: [`${cellsOf(board).join('')}${turn === 'B' ? 1 : 2}`] };
}
const legal = (s: State): number[][] => game.getLegalMoves(s, s.toMove!).map((m: any) => m.path);
/** Each legal move as the square it leaves and the one it ends on. */
const ends = (s: State) => legal(s).map((p) => `${p[0]}-${p.at(-1)}`).sort();
const from = (square: number, to: string) => to.split(' ').map((t) => `${square}-${t}`).sort();
const go = (s: State, ...path: number[]) => game.applyMove(s, s.toMove!, { path }, rng) as any;
const play = (s: State, ...moves: number[][]): State => {
  for (const m of moves) {
    const res = go(s, ...m);
    assert.ok(res.ok, `${m.join('-')}: ${res.error}`);
    s = res.state;
  }
  return s;
};

const ways = (b: Board, cells: Cells, side: Side, depth: number): number => {
  const all = plays(b, cells, side);
  return depth === 1 ? all.length : all.reduce((n, p) => n + ways(b, after(b, cells, p), (3 - side) as Side, depth - 1), 0);
};
const counted = (kind: Rules, cells: Cells, side: Side, known: number[]) =>
  assert.deepEqual(known.map((_, i) => ways(BOARDS[kind], cells, side, i + 1)), known);

// Counts published by Aart Bik: https://damforum.nl/viewtopic.php?p=96911 and https://talkchess.com/viewtopic.php?p=482292
test('the first moves can go in as many ways as is known, on both boards', () => {
  counted('english', opening(BOARDS.english), 1, [7, 49, 302, 1469, 7361, 36768, 179740]);
  counted('international', opening(BOARDS.international), 2, [9, 81, 658, 4265, 27117, 167140]);
  counted('international', opening(BOARDS.international).map((c) => c && c + 2), 2, [17, 79, 352, 1399, 7062, 37589]);
});

test('three later international positions can go in as many ways as is known', () => {
  for (const [fen, known] of [
    ['B:W6,9,10,11,20,21,22,23,30,K31,33,37,41,42,43,44,46:BK17,K24', [14, 55, 1168, 5432, 87195]],
    ['W:W25,27,28,30,32,33,34,35,37,38:B12,13,14,16,18,19,21,23,24,26', [6, 12, 30, 73, 215, 590, 1944, 6269, 22369, 88050]],
    ['W:W6,7,8,9,10:B41,42,43,44,45', [9, 81, 795, 7578, 86351]],
  ] as const) counted('international', cellsOf(at('international', fen).board), fen[0] === 'B' ? 1 : 2, [...known]);
});

test('the examples in the official international rules', () => {
  for (const [fen, moves] of [
    ['W:WK23', from(23, '18 12 7 1 19 14 10 5 28 32 37 41 46 29 34 40 45')],
    ['W:W35:B30,K40', from(35, '24 44')],
    ['W:WK41:B23', from(41, '19 14 10 5')],
    ['W:W47:B13,14,22,24,31,34,K41,44', from(47, '49')],
    ['W:WK1:B7,9,17,19,20,30,31,33,43,44', from(1, '15')],
    ['B:W27,28,38,39,42:BK25', from(25, '33')],
    ['W:WK48:B7,8,31,34,K42,44', from(48, '50')],
    ['W:W26:B12,K21,31,32', from(26, '8 28')],
    ['W:W15:B9,10', from(15, '13')],
  ] as const) assert.deepEqual(ends(at('international', fen)), [...moves], fen);
});

test('s0 starts: Black in the English game, White in the international one', () => {
  for (const [kind, sides] of [['english', ['s0', 's1']], ['international', ['s1', 's0']]] as const) {
    const s = start(kind);
    assert.deepEqual([s.toMove, s.sides], ['s0', [...sides]]);
    assert.deepEqual(game.getLegalMoves(s, 's1'), []);
  }
  assert.deepEqual(ends(start()), ['10-14', '10-15', '11-15', '11-16', '12-16', '9-13', '9-14']);
});

test('English men take forwards only, and international men take backwards too', () => {
  assert.deepEqual(ends(at('english', 'B:B15:W10')), ['15-18', '15-19']);
  assert.deepEqual(ends(at('international', 'B:B23:W18')), ['23-12']);
});

test('an English king goes one square, and takes only what stands next to it', () => {
  assert.deepEqual(ends(at('english', 'B:BK15:W32')), from(15, '10 11 18 19'));
  assert.deepEqual(ends(at('english', 'B:BK1:W10')), from(1, '5 6'), 'a gap away is too far to take');
  assert.deepEqual(ends(at('english', 'B:BK15:W10')), ['15-6']);
});

test('the English game lets you take fewer, but not stop halfway', () => {
  const fewer = at('english', 'B:B1,12:W6,15,16,32');
  assert.deepEqual(legal(fewer), [[1, 10, 19], [12, 19]]);
  assert.ok(go(fewer, 12, 19).ok, 'one man, with two there to be taken');
  assert.equal(go(fewer, 1, 10).error, 'That man has more to take from there. Go on.');
});

test('a man crowned by a jump stops there', () => {
  const s = at('english', 'B:B22:W26,27');
  assert.deepEqual(legal(s), [[22, 31]]);
  const res = go(s, 22, 31);
  assert.deepEqual(res.events, [{ type: 'moved', seat: 's0', path: [22, 31], taken: [26], crowned: true }]);
  assert.equal(res.state.board[30], 'B22');
  assert.deepEqual(res.state.taken, ['w26']);
  assert.equal(res.state.toMove, 's1', 'the man on 27 is safe this turn');
});

test('the game is won by taking every man, or by leaving them no move', () => {
  const cleared = go(at('english', 'B:B14:W18'), 14, 23);
  assert.deepEqual(cleared.events.at(-1), { type: 'won', seat: 's0', why: 'cleared' });
  assert.deepEqual(game.outcome(cleared.state), { winners: ['s0'], scores: { s0: 1, s1: 0 } });
  assert.deepEqual(game.activeSeats(cleared.state), []);
  const blocked = go(at('english', 'B:B1,20:W5'), 20, 24);
  assert.deepEqual(blocked.events.at(-1), { type: 'won', seat: 's0', why: 'blocked' });
  assert.deepEqual(game.outcome(blocked.state), { winners: ['s0'], scores: { s0: 2, s1: 1 } });
  assert.equal(game.outcome(start()), null, 'and not before');
});

const drawn = (res: any, why: string, scores: object) => {
  assert.deepEqual(res.events.at(-1), { type: 'drawn', why });
  assert.deepEqual([res.state.drawn, res.state.winner], [why, null]);
  assert.deepEqual(game.activeSeats(res.state), []);
  assert.deepEqual(game.outcome(res.state), { winners: [...res.state.sides], scores });
};

test('a position that comes up a third time is a draw', () => {
  const round = [[1, 6], [32, 27], [6, 1], [27, 32]];
  const s = play(at('english', 'B:BK1:WK32'), ...round, ...round.slice(0, 3));
  assert.deepEqual([s.seen, s.toMove], [2, 's1']);
  drawn(go(s, 27, 32), 'repeat', { s0: 1, s1: 1 });
});

test('too many turns with only kings moving is a draw: 40 each in the English game, 25 in the international one', () => {
  assert.deepEqual(QUIET, { english: 80, international: 50 });
  for (const kind of ['english', 'international'] as const) {
    const s = { ...at(kind, 'B:B2,K1:W50,K32'.replace('50', kind === 'english' ? '31' : '50')), quiet: QUIET[kind] - 1 };
    drawn(go(s, 1, 6), 'quiet', { s0: 2, s1: 2 });
    const man = go(s, 2, 7);
    assert.deepEqual([man.state.quiet, man.state.drawn], [0, null], 'a man moving starts the count again');
  }
});

test('a lone international king is safe after 16 turns each against three, and 5 against fewer', () => {
  const caught = go(at('international', 'W:W27,K46,K47:BK5,22'), 27, 18).state;
  assert.deepEqual(caught.few, { limit: 32, turns: 0 });
  assert.deepEqual(go(at('international', 'W:W35,K46,K47,K49:BK5'), 35, 30).state.few, { limit: 0, turns: 0 }, 'four have no limit');
  const two = { ...at('international', 'B:BK5:W14,K46,K47'), few: { limit: 32, turns: 20 } };
  assert.deepEqual(go(two, 5, 19).state.few, { limit: 10, turns: 0 }, 'the count starts again when the king takes one of the three');
  for (const [fen, limit, scores] of [['W:WK46,K47,K49:BK5', 32, { s0: 3, s1: 1 }], ['W:WK47:BK5', 10, { s0: 1, s1: 1 }]] as const) {
    const s = { ...at('international', fen), few: { limit, turns: limit - 2 } };
    const next = go(s, 47, 42).state;
    assert.equal(next.drawn, null);
    drawn(go(next, 5, 10), 'few', scores);
  }
  assert.equal(go(at('english', 'B:BK1:WK32'), 1, 6).state.few.limit, 0, 'the English game has no such limit');
});

test('a refusal says why', () => {
  const why = (s: State, ...path: number[]) => go(s, ...path).error;
  const s = start();
  assert.equal(why(s, 14, 18), 'There is no man on that square.');
  assert.equal(why(s, 21, 17), 'That man belongs to the other player.');
  assert.equal(why(s, 1, 5), 'That man has nowhere to go.');
  assert.equal(why(s, 9, 18), 'A man moves one square forwards, along a diagonal.');
  assert.equal(why(at('english', 'B:B9:W32'), 9, 5), 'Men only move forwards.');
  assert.equal(why(at('english', 'B:BK9:W32'), 9, 18), 'A king moves one square, along a diagonal.');
  assert.equal(why(at('international', 'B:BK9:W50'), 9, 10), 'A king moves along a clear diagonal.');

  const take = at('english', 'B:B1,2:W6,15');
  assert.equal(why(take, 2, 7), 'You have to take when you can. Go by a marked square.');
  assert.equal(why(at('english', 'B:B1,12:W6,15'), 12, 16), 'You have to take when you can, and this man has nothing to take.');
  assert.equal(why(take, 1, 10), 'That man has more to take from there. Go on.');

  const round = at('english', 'B:BK6,12:W9,10,16,17,18,32');
  assert.deepEqual(legal(round), [[6, 15, 22, 13, 6], [12, 19]]);
  assert.equal(why(round, 6, 13), 'That way round takes the same men. Go by a marked square.');
  assert.equal(why(round, 6, 2), 'You have to take when you can. Go by a marked square.');

  const most = at('international', 'W:W35,40:B30,34,23');
  assert.deepEqual(legal(most), [[40, 29, 18]]);
  assert.equal(why(most, 35, 24), 'You have to take the most you can. Another man takes 2.');
  assert.equal(why(most, 40, 30), 'Go by a marked square, and take 2.');

  assert.equal((game.applyMove(s, 's1', { path: [21, 17] }, rng) as any).error, 'It is not your turn yet.');
  for (const move of [null, {}, { path: [] }, { path: [0, 5] }, { path: [9, 33] }, { path: [9.5] }]) assert.equal((game.applyMove(s, 's0', move, rng) as any).error, 'Choose a man, then a dark square.');
  assert.equal((game.applyMove({ ...s, toMove: null }, 's0', { path: [9, 14] }, rng) as any).error, 'The game is over, so no more moves can be made.');
});

test('the players don’t get the list of earlier positions', () => assert.ok(!('history' in (game.projectView(start(), 's0') as object))));
