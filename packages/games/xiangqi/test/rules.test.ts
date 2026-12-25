// Chinese Chess's rules against known answers: how many ways a game can go, a short game with its moves written down, and every way one can end.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createRng } from '@boardgamecommons/core';
import { Board, boardOf, from, fromFen, name, START, to } from '../src/board.ts';
import { judge, QUIET, type Ending, type State } from '../src/index.ts';
import { at, game, read, seats, SHORT } from './at.ts';

const rng = createRng('xiangqi-test');
const start = (): State => game.setup({ seats, rng });
const go = (s: State, m: any) => game.applyMove(s, s.toMove!, typeof m === 'string' ? read(m) : m, rng) as any;
const play = (s: State, moves: string): State => {
  for (const m of moves.split(/\s+/)) {
    const res = go(s, m);
    assert.ok(res.ok, `${m}: ${res.error}`);
    s = res.state;
  }
  return s;
};
const why = (s: State, m: any): string => {
  const res = go(s, m);
  assert.equal(res.ok, false, JSON.stringify(m));
  return res.error;
};
const ended = (s: State, how: Ending, winner: string | null) => {
  assert.deepEqual(s.end, { how, winner });
  assert.deepEqual(game.outcome(s), { winners: winner ? [winner] : seats });
  assert.deepEqual([s.toMove, game.activeSeats(s), game.getLegalMoves(s, 's0'), game.getLegalMoves(s, 's1')], [null, [], [], []]);
};
const again = (round: string, times: number) => Array(times).fill(round).join(' ');

const ways = (b: Board, depth: number): number => {
  let n = 0;
  for (const m of b.moves()) {
    if (!b.play(m)) continue;
    n += depth > 1 ? ways(b, depth - 1) : 1;
    b.back();
  }
  return n;
};
// From https://www.chessprogramming.org/Chinese_Chess_Perft_Results
const PUBLISHED: [string, number[]][] = [
  [START, [44, 1920, 79666]],
  ['r1ea1a3/4kh3/2h1e4/pHp1p1p1p/4c4/6P2/P1P2R2P/1CcC5/9/2EAKAE2 w', [38, 1128, 43929]],
  ['1ceak4/9/h2a5/2p1p3p/5cp2/2h2H3/6PCP/3AE4/2C6/3A1K1H1 w', [7, 281, 8620]],
  ['5a3/3k5/3aR4/9/5r3/5h3/9/3A1A3/5K3/2EC2E2 w', [25, 424, 9850]],
  ['CRH1k1e2/3ca4/4ea3/9/2hr5/9/9/4E4/4A4/4KA3 w', [28, 516, 14808]],
  ['R1H1k1e2/9/3aea3/9/2hr5/2E6/9/4E4/4A4/4KA3 w', [21, 364, 7626]],
  ['C1hHk4/9/9/9/9/9/h1pp5/E3C4/9/3A1K3 w', [28, 222, 6241]],
  ['4ka3/4a4/9/9/4H4/p8/9/4C3c/7h1/2EK5 w', [23, 345, 8124]],
  ['2e1ka3/9/e3H4/4h4/9/9/9/4C4/2p6/2EK5 w', [21, 195, 3883]],
  ['1C2ka3/9/C1Hae1h2/p3p3p/6p2/9/P3P3P/3AE4/3p2c2/c1EAK4 w', [30, 830, 22787]],
  ['ChH1k1e2/c3a4/4ea3/9/2hr5/9/9/4C4/4A4/4KA3 w', [19, 583, 11714]],
];
test('games can go in as many ways as is published', () => {
  for (const [fen, known] of PUBLISHED) {
    const b = fromFen(fen);
    assert.deepEqual(known.map((_, i) => ways(b, i + 1)), known, fen);
  }
});
test('a position has one number, however it was reached, and taking moves back restores it', () => {
  const sums = (b: Board) => [b.key, b.early, b.late, b.fight, b.quiet, ...b.generals, ...b.count, ...b.of, Number(b.check())];
  for (let g = 0; g < 20; g++) {
    const pick = createRng(`key-${g}`);
    let s = start();
    const b = fromFen(START);
    const before: number[][] = [];
    for (let n = 0; n < 120 && s.toMove; n++) {
      before.push(sums(b));
      const legal = b.legal();
      const m = legal[pick.int(legal.length)];
      assert.ok(b.play(m));
      s = go(s, { kind: 'move', from: name(from(m)), to: name(to(m)) }).state;
      assert.deepEqual(sums(b), sums(boardOf(s)), `game ${g}, move ${n}`);
      assert.equal(s.positions.at(-1), b.key);
    }
    while (before.length) {
      b.back();
      assert.deepEqual(sums(b), before.pop());
    }
  }
});

test('a short game plays through to mate, with its moves as players write them', () => {
  let s = start();
  const written: string[] = [];
  for (const m of SHORT.split(' ')) {
    const res = go(s, m);
    assert.ok(res.ok, `${m}: ${res.error}`);
    written.push(res.events[0].written);
    if (m === 'e3e7') assert.deepEqual(res.events, [{ type: 'moved', seat: 's0', man: 'cannon', from: 'e3', to: 'e7', written: 'C5+4', taken: 'soldier' }]);
    s = res.state;
  }
  assert.deepEqual(written, 'H8+7 C2=3 C2=5 R9+2 C5+4 C3-1 C8+5 C3=6 C8=5'.split(' '));
  assert.deepEqual(s.taken, ['se7']);
  ended(s, 'checkmate', 's0');
});

test('a move is written so that it can only mean one', () => {
  const written = (fen: string, m: string) => go(at(fen), m).events[0].written;
  const two = '3g5/9/9/9/4R4/9/9/4R4/9/5G3 w';
  assert.deepEqual([written(two, 'e6e7'), written(two, 'e3a3')], ['+R+1', '-R=9']);
  // Black counts files from the other side, and forward is the other way.
  assert.deepEqual([written('3g5/9/9/9/4r4/9/9/4r4/9/5G3 b', 'e3e2'), written('4g4/9/9/9/9/9/9/9/r8/3G5 b', 'a2a4')], ['+R+1', 'R1-2']);
  const three = '3g5/9/4S4/4S4/4S4/9/9/9/9/5G3 w';
  assert.deepEqual(['e8d8', 'e7d7', 'e6d6'].map((m) => written(three, m)), ['15=6', '25=6', '35=6']);
  const pairs = '3g5/9/2S1S4/2S1S4/9/9/9/9/9/5G3 w';
  assert.deepEqual(['c8b8', 'e7f7'].map((m) => written(pairs, m)), ['17=8', '25=4']);
});

test('a player left without a move loses, in check or not', () => {
  ended(play(at('3g5/9/R8/9/9/9/9/9/9/4G4 w'), 'a8a9'), 'stalemate', 's0');
  ended(play(at('4g4/R8/9/9/9/9/9/9/9/1R1G5 w'), 'b1b10'), 'checkmate', 's0');
});

test('the third time a position comes up is a draw, when nobody forced it', () => {
  const round = 'a1a2 a10a9 a2a1 a9a10';
  const s = play(start(), `${round} a1a2 a10a9 a2a1`);
  assert.equal(s.end, null);
  assert.deepEqual(game.projectView(s, null).last, [{ from: 'a9', to: 'a10', how: 'repeated', winner: null }]);
  ended(play(s, 'a9a10'), 'repeated', null);
});

const LONE = '4g4/9/9/9/9/9/9/9/9/R2G5 w';
test('a player who gives check all the way round a repetition loses', () => {
  const round = 'e10e9 a10a9 e9e10 a9a10';
  const s = play(at(LONE), `a1a10 ${round} e10e9 a10a9 e9e10`);
  assert.deepEqual(game.projectView(s, 's0').last, [{ from: 'a9', to: 'a10', how: 'perpetual-check', winner: 's1' }]);
  ended(play(s, 'a9a10'), 'perpetual-check', 's1');
  // One quiet move among them makes it a draw.
  ended(play(at(LONE), `a1a10 ${again('e10e9 a10a8 e9e10 a8a10', 2)}`), 'repeated', null);
  // The same with Black giving the checks.
  ended(play(at('5g3/9/9/9/9/9/9/9/9/r3G4 w'), again('e1e2 a1a2 e2e1 a2a1', 2)), 'perpetual-check', 's0');
});

const HUNT = '3g5/9/9/9/1c7/9/9/9/9/R4G3 w';
test('a player who keeps chasing the same piece loses, unless something guards it', () => {
  const round = 'b6c6 b1c1 c6b6 c1b1';
  ended(play(at(HUNT), `a1b1 ${again(round, 2)}`), 'perpetual-chase', 's1');
  ended(play(at('3g5/9/9/9/1c6r/9/9/9/9/R4G3 w'), `a1b1 ${again(round, 2)}`), 'repeated', null);
});

test('both at fault, or neither, is a draw, and giving check is worse than chasing', () => {
  // Two rounds of four moves, ending where they began. Each says what the first player and then the second did.
  const told = (first: string[], second: string[]) => judge([1, 2, 3, 4, 1, 2, 3, 4, 1], ['', ...Array.from({ length: 8 }, (_, i) => (i % 2 ? second[(i >> 1) % second.length] : first[(i >> 1) % first.length]))]);
  assert.deepEqual(told([''], ['+']), { how: 'perpetual-check', loser: 'mover' });
  assert.deepEqual(told(['+'], ['']), { how: 'perpetual-check', loser: 'other' });
  assert.deepEqual(told(['+'], ['+']), { how: 'repeated', loser: null });
  assert.deepEqual(told(['+'], ['ca1']), { how: 'perpetual-check', loser: 'other' });
  assert.deepEqual(told([''], ['ca1 hb1', 'hb1']), { how: 'perpetual-chase', loser: 'mover' });
  assert.deepEqual(told(['Ca1'], ['ca1']), { how: 'repeated', loser: null });
  assert.deepEqual(told([''], ['ca1', 'hb1']), { how: 'repeated', loser: null }, 'a different piece each time');
  assert.deepEqual(told([''], ['+', 'hb1']), { how: 'repeated', loser: null }, 'checks and chases by turns');
  assert.equal(judge([1, 2, 1], ['', '+', '+']), null);
});

test('only some threats count as chasing', () => {
  const threats = (fen: string) => fromFen(fen).threats().map((m) => name(from(m)) + name(to(m))).sort();
  assert.deepEqual(threats('3g5/9/9/9/1h7/9/9/9/9/1R3G3 w'), ['b1b6'], 'a loose piece');
  assert.deepEqual(threats('3g5/9/9/9/1h6r/9/9/9/9/1R3G3 w'), [], 'a guarded one');
  assert.deepEqual(threats('3g5/9/9/9/1s7/9/9/9/9/1R3G3 w'), [], 'a soldier on its own side');
  assert.deepEqual(threats('3g5/9/9/9/9/1s7/9/9/9/1R3G3 w'), ['b1b5'], 'a soldier across the river');
  assert.deepEqual(threats('3g5/9/9/1h7/1S7/9/9/9/9/5G3 w'), [], 'a threat by a soldier');
  assert.deepEqual(threats('3g5/9/9/9/9/9/9/9/4h4/4G4 w'), [], 'a threat by a general');
  assert.deepEqual(threats('3g5/9/9/9/1r7/9/9/9/9/1R3G3 w'), [], 'chariots that threaten each other');
  assert.deepEqual(threats('3g5/9/9/2r5r/9/1H7/9/9/9/5G3 w'), ['b5c7'], 'a guarded chariot, by a horse');
});

test('fifty moves each with nothing taken is a draw, and so is nobody left who can cross the river', () => {
  assert.equal(play(at(LONE, QUIET - 2), 'a1a2').end, null);
  ended(play(at(LONE, QUIET - 1), 'a1a2'), 'fifty', null);
  ended(play(at('4g4/R8/9/9/9/9/9/9/9/1R1G5 w', QUIET - 1), 'b1b10'), 'checkmate', 's0');
  ended(play(at('3gea3/9/9/9/9/9/9/9/4s4/4GAE2 w'), 'e1e2'), 'dead', null);
});

test('a draw is offered once in ten moves, stands until it is answered, and either player may give up', () => {
  const offered = go(start(), 'offer');
  assert.deepEqual(offered.events, [{ type: 'offered', seat: 's0' }]);
  assert.equal(offered.state.toMove, 's0');
  assert.equal(why(offered.state, 'offer'), 'Your offer already stands. Now make your move.');
  const asked = play(offered.state, 'b1c3');
  assert.equal(asked.offer, 's0');
  assert.equal(why(asked, 'offer'), 'They have offered you a draw. Accept it, or play on.');
  ended(play(asked, 'accept'), 'agreed', null);
  const declined = go(asked, 'b10c8');
  assert.deepEqual([declined.events[1], declined.state.offer], [{ type: 'declined', seat: 's1' }, null]);
  assert.equal(why(declined.state, 'offer'), 'You offered a draw a short while ago. Play on a little first.');
  assert.equal(why(declined.state, 'accept'), 'Nobody has offered you a draw.');
  const res = go(declined.state, 'resign');
  assert.deepEqual(res.events, [{ type: 'resigned', seat: 's0' }, { type: 'ended', how: 'resigned', winner: 's1' }]);
  ended(res.state, 'resigned', 's1');
  assert.equal((game.applyMove(res.state, 's1', read('b1c3'), rng) as any).error, 'The game is over, so no more moves can be made.');
});

test('a refusal says why', () => {
  const s = start();
  assert.equal((game.applyMove(s, 's1', read('b10c8'), rng) as any).error, 'It is not your turn yet.');
  for (const [m, words] of [
    ['e5e6', 'There is nothing on that point to move.'],
    ['b10c8', 'That is the other player’s piece.'],
    ['a1b1', 'Your own piece stands there.'],
    ['a1c2', 'A chariot moves in a straight line.'],
    ['a1a5', 'Something stands in the way.'],
    ['b3b9', 'A cannon jumps only to take.'],
    ['b3b8', 'A cannon takes by jumping over exactly one piece.'],
    ['b1d2', 'Something stands beside the horse and blocks that way.'],
    ['b1b2', 'A horse moves one point along a line, then one diagonally outward.'],
    ['c1c2', 'An elephant moves exactly two points diagonally.'],
    ['d1e3', 'An advisor moves one point along the palace’s diagonals.'],
    ['d1c2', 'An advisor may not leave the palace.'],
    ['e1e3', 'The general moves one point along a line.'],
    ['a4b4', 'A soldier moves sideways only once it is across the river.'],
    ['a4a6', 'A soldier moves one point at a time, and never back.'],
    ['a1a11', 'That point is not on the board.'],
  ]) assert.equal(why(s, m), words, m);
  for (const bad of [{ kind: 'castle' }, null, [], 7]) assert.equal((game.applyMove(s, 's0', bad as any, rng) as any).error, 'Move one of your pieces.');
  assert.equal(why(at('4g4/9/9/9/9/4H4/9/9/9/4G4 w'), 'e5c4'), 'The two generals may not face each other with nothing between them.');
  assert.equal(why(at('3gr4/9/9/9/9/4H4/9/9/9/4G4 w'), 'e5c4'), 'That would leave your general in check.');
  assert.equal(why(at('3gr4/9/9/9/9/H8/9/9/9/4G4 w'), 'a5b7'), 'Your general would still be in check.');
  assert.equal(why(at('3gr4/9/9/9/9/H8/9/9/9/4G4 w'), 'a5a5'), 'You are in check, and moving that piece doesn’t help.');
  assert.equal(why(at('3g5/9/9/9/9/9/9/3G5/9/9 w'), 'd3c3'), 'The general may not leave the palace.');
  assert.equal(why(at('3g5/9/9/9/9/2E6/9/9/9/4G4 w'), 'c5e7'), 'An elephant may not cross the river.');
  assert.equal(why(at('3g5/9/9/9/9/9/9/9/3S5/2E1G4 w'), 'c1e3'), 'Something stands in the middle of that elephant’s step.');
});

test('every piece keeps its name, and what the rules count is kept back from the table', () => {
  const names = (s: State) => [...s.board.cells.filter(Boolean), ...s.taken].map(String).sort();
  const all = names(start());
  assert.deepEqual([all.length, new Set(all).size], [32, 32]);
  for (let g = 0; g < 10; g++) {
    const pick = createRng(`names-${g}`);
    let s = start();
    while (s.toMove && s.ply < 200) {
      const moves = game.getLegalMoves(s, s.toMove).filter((m: any) => m.kind === 'move');
      s = go(s, moves[pick.int(moves.length)]).state;
    }
    assert.deepEqual(names(s), all);
  }
  const { positions: _p, did: _d, ...shown } = start();
  assert.deepEqual(game.projectView(start(), null), { ...shown, check: false, last: [] });
  assert.equal(game.setup({ seats, rng, options: { signs: 'simple' } }).signs, 'simple');
});
