// Shogi's rules against known answers: how many ways a game can go, a short game with its moves written down, and every way one can end.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createRng, type Game } from '@boardgamecommons/core';
import { Board, boardOf, dropped, from, fromSfen, KINDS, name, promotes, square, START, to, writtenMan, type Ply } from '../src/board.ts';
import rules, { LONGEST, type Ending, type State } from '../src/index.ts';

const game = rules as unknown as Game<any, any, any>;
const seats = ['s0', 's1'];
const rng = createRng('shogi-test');
const start = (): State => game.setup({ seats, rng });

/** A game under way, from a position as Shogi programs write one (SFEN). Each piece is named by where it stands or lies. */
function at(sfen: string, ply = 100): State {
  const b = fromSfen(sfen);
  const board = start().board.map((_, i) => {
    const sq = square(`${9 - (i % 9)}${'abcdefghi'[(i / 9) | 0]}`);
    return b.at[sq] ? writtenMan(b.at[sq]) + name(sq) : null;
  });
  const hands = [0, 1].map((side) => KINDS.flatMap((_, kind) => (kind && kind < 8 ? Array.from({ length: b.hand[side * 8 + kind] }, (_, i) => `${writtenMan(kind + side * 16)}${side}${kind}${i}`) : [])));
  const s = { ...start(), board, hands: hands as State['hands'], ply: ply + b.side, toMove: seats[b.side] };
  return { ...s, positions: [...Array.from({ length: s.ply }, (_, i) => -1 - i), boardOf(s).key], checks: `${'0'.repeat(s.ply)}${b.check() ? 1 : 0}` };
}
/** Moves are written 7g7f, 8h2b+ to promote, and B*3c to drop. */
const read = (m: string) =>
  m[1] === '*' ? { kind: 'drop', man: KINDS[' PLNSGBRK'.indexOf(m[0])], to: m.slice(2) } : /\d/.test(m) ? { kind: 'move', from: m.slice(0, 2), to: m.slice(2, 4), ...(m[4] ? { promote: true } : {}) } : { kind: m };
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

const ways = (b: Board, depth: number): number => {
  let n = 0;
  for (const m of b.moves()) {
    if (!b.play(m)) continue;
    n += depth > 1 ? ways(b, depth - 1) : 1;
    b.back();
  }
  return n;
};
test('games can go in as many ways as is published', () => {
  for (const [sfen, known] of [
    [START, [30, 900, 25470]],
    // A middle game with full hands, where drops, promotion and checks all meet.
    ['l6nl/5+P1gk/2np1S3/p1p4Pp/3P2Sp1/1PPb2P1P/P5GS1/R8/LN4bKL w RGgsn5p 1', [207, 28684]],
    // The position with the most moves there can be.
    ['R8/2K1S1SSk/4B4/9/9/9/9/9/1L1L1L3 b RBGSNLP3g3n17p 1', [593, 105677]],
  ] as const) {
    const b = fromSfen(sfen);
    assert.deepEqual(known.map((_, i) => ways(b, i + 1)), known, sfen);
    assert.equal(b.legal().length, known[0]);
  }
});

const asMove = (m: Ply) => (dropped(m) ? { kind: 'drop', man: KINDS[from(m)], to: name(to(m)) } : { kind: 'move', from: name(from(m)), to: name(to(m)), ...(promotes(m) ? { promote: true } : {}) });
test('a position has one number, however it was reached, and taking moves back restores it', () => {
  const sums = (b: Board) => [b.key, b.sum, ...b.hand, ...b.files, ...b.kings, ...b.count, Number(b.check())];
  for (let g = 0; g < 20; g++) {
    const pick = createRng(`key-${g}`);
    let s = start();
    const b = fromSfen(START);
    const before: number[][] = [];
    for (let n = 0; n < 120 && s.toMove; n++) {
      before.push(sums(b));
      const legal = b.legal();
      const m = legal[pick.int(legal.length)];
      assert.ok(b.play(m));
      s = go(s, asMove(m)).state;
      assert.deepEqual(sums(b), sums(boardOf(s)), `game ${g}, move ${n}`);
      assert.deepEqual([s.positions.at(-1), s.checks.at(-1)], [b.key, String(Number(b.check()))]);
    }
    while (before.length) {
      b.back();
      assert.deepEqual(sums(b), before.pop());
    }
  }
});

test('a short game plays through to mate, with its moves as players write them', () => {
  let s = start();
  const text: string[] = [];
  for (const m of '7g7f 3c3d 8h2b+ 6a7b 2b2a 5c5d B*3c 5a6a N*5c 6a5b 5c4a+ 5b4a G*5a'.split(' ')) {
    const res = go(s, m);
    assert.ok(res.ok, `${m}: ${res.error}`);
    text.push(res.events[0].text);
    s = res.state;
  }
  assert.deepEqual(text, 'P-7f P-3d Bx2b+ G-7b +Bx2a P-5d B*3c K-6a N*5c K-5b Nx4a+ Kx4a G*5a'.split(' '));
  ended(s, 'checkmate', 's0');
});

test('what is taken changes sides, is no longer promoted, and keeps its own name', () => {
  let s = play(start(), '7g7f 3c3d 8h2b+');
  assert.deepEqual([s.hands, s.board[16]], [[['B2b'], []], '+B8h']);
  s = play(s, '3a2b');
  assert.deepEqual(s.hands, [['B2b'], ['b8h']]);
  const res = go(s, 'B*5e');
  assert.deepEqual([res.state.board[40], res.state.hands[0]], ['B2b', []]);
  assert.deepEqual(res.events, [{ type: 'dropped', seat: 's0', man: 'bishop', to: '5e', text: 'B*5e' }]);
});

test('promotion is a choice going in, within and coming out, and forced where a piece could never move again', () => {
  const both = (s: State, m: string) => [go(s, m).ok, go(s, `${m}+`).ok];
  const s = at('4k4/P1N6/L1N6/6S2/2B6/9/9/9/4K4 b - 1');
  assert.deepEqual(both(s, '3d3c'), [true, true], 'going in');
  assert.deepEqual(both(at('4k4/9/6S2/9/9/9/9/9/4K4 b - 1'), '3c4d'), [true, true], 'coming out');
  assert.deepEqual(both(s, '7e6d'), [true, false], 'still outside');
  assert.equal(why(s, '7e6d+'), 'That piece can’t be promoted by this move.');
  assert.equal(why(s, '9b9a'), 'It could never move again from there, so it has to be promoted.');
  assert.deepEqual(both(s, '7c8a'), [false, true]);
  assert.deepEqual(both(at('4k4/9/9/2N6/9/9/9/9/4K4 b - 1'), '7d8b'), [false, true]);
  assert.deepEqual(both(at('4k4/9/L8/9/9/9/9/9/4K4 b - 1'), '9c9b'), [true, true]);
  assert.deepEqual(both(at('4k4/9/9/9/9/9/p8/9/4K4 w - 1'), '9g9h'), [true, true], 'the other player’s far side is the near one');
  for (const [sfen, m] of [['4k4/9/6G2/9/9/9/9/9/4K4 b - 1', '3c3b+'], ['4k4/9/6+S2/9/9/9/9/9/4K4 b - 1', '3c3b+']]) assert.equal(why(at(sfen), m), 'That piece can’t be promoted by this move.');
  assert.equal(why(s, { kind: 'move', from: '3d', to: '3c', promote: 'yes' }), 'Say whether the piece is promoted.');
});

test('a drop needs an empty square, a move to make from it, and for a pawn a file without one', () => {
  const s = at('4k4/9/9/9/9/9/P8/9/4K4 b PLN 1');
  assert.equal(why(s, 'P*9c'), 'You already have a pawn on that file. Promoted ones don’t count.');
  assert.equal(why(s, 'P*8a'), 'A pawn dropped there could never move.');
  assert.equal(why(s, 'L*8a'), 'A lance dropped there could never move.');
  assert.equal(why(s, 'N*8b'), 'A knight dropped there could never move.');
  assert.ok(go(s, 'L*8b').ok && go(s, 'N*8c').ok && go(s, 'P*8b').ok);
  assert.equal(why(s, 'N*9g'), 'A piece from your hand needs an empty square.');
  assert.equal(why(s, 'G*8e'), 'You have no gold in hand.');
  assert.equal(why(s, { kind: 'drop', man: 'king', to: '8e' }), 'Choose a piece you have in hand.');
  assert.ok(go(at('4k4/9/9/9/9/9/+P8/9/4K4 b P 1'), 'P*9c').ok, 'a promoted pawn doesn’t count');
  const theirs = at('4k4/9/9/9/9/9/9/9/4K4 w pn 1');
  assert.equal(why(theirs, 'P*8i'), 'A pawn dropped there could never move.');
  assert.equal(why(theirs, 'N*8h'), 'A knight dropped there could never move.');
  assert.ok(go(theirs, 'P*8h').ok);
});

test('a dropped pawn may give check but not mate, and any other piece may mate', () => {
  // The king is shut in by its own lance and pawn, and a gold guards the square in front of it.
  const corner = at('7lk/7p1/8G/9/9/9/9/9/4K4 b PR 1');
  assert.equal(why(corner, 'P*1b'), 'A pawn may not be dropped to give checkmate.');
  assert.equal(game.getLegalMoves(corner, 's0').some((m: any) => m.man === 'pawn' && m.to === '1b'), false);
  ended(play(corner, 'R*1b'), 'checkmate', 's0');
  ended(play(at('7lk/7p1/8P/8L/9/9/9/9/4K4 b - 1'), '1c1b'), 'checkmate', 's0');
  const open = go(at('8k/9/9/9/9/9/9/9/4K4 b P 1'), 'P*1b');
  assert.deepEqual([open.ok, open.events[0].check], [true, true]);
});

const AROUND = '2h3h 8b7b 3h2h 7b8b';
test('the fourth time a position comes up is a draw', () => {
  const s = play(start(), `${AROUND} ${AROUND}`);
  assert.deepEqual([s.end, game.projectView(s, null).seen], [null, 3]);
  ended(play(s, AROUND), 'repetition', null);
  // With something else in hand it is another position.
  assert.notEqual(boardOf(at('4k4/9/9/9/9/9/9/9/4K4 b P 1')).key, boardOf(at('4k4/9/9/9/9/9/9/9/4K4 b - 1')).key);
  assert.notEqual(boardOf(at('4k4/9/9/9/9/9/9/9/4K4 b P 1')).key, boardOf(at('4k4/9/9/9/9/9/9/9/4K4 w P 1')).key);
});

test('a player who gives check all the way round a repetition loses', () => {
  // The rook on the sixth file checks the king along the rank whichever way it steps.
  let s = at('9/3Rk4/9/9/9/9/9/9/K8 w - 1');
  const round = '5b5c 6b6c 5c5b 6c6b';
  s = play(s, `${round} ${round}`);
  assert.equal(s.end, null);
  ended(play(s, round), 'perpetual', 's1');
  // One quiet move among them makes it a draw.
  const quiet = '5b5c 6b6a 5c5b 6a6b';
  ended(play(at('9/3Rk4/9/9/9/9/9/9/K8 w - 1'), `${round} ${round} ${quiet}`), 'repetition', null);
  // The same with the second player giving the checks.
  const other = '5h5g 6h6g 5g5h 6g6h';
  ended(play(at('8k/9/9/9/9/9/9/3rK4/9 b - 1'), `${other} ${other} ${other}`), 'perpetual', 's0');
});

test('a king far enough on wins by entering, with ten others there and the points', () => {
  const enter = (sfen: string) => go(at(sfen), 'enter');
  // Nine golds and pawns with a rook and a bishop make eighteen on the board, and the hand the rest.
  const full = 'K1GGSS3/PPPPP4/R8/9/9/9/9/9/8k b';
  const res = enter(`${full} RB4P 1`);
  assert.ok(res.ok, res.error);
  assert.deepEqual(res.events, [{ type: 'entered', seat: 's0', points: 28 }, { type: 'ended', how: 'entered', winner: 's0' }]);
  ended(res.state, 'entered', 's0');
  assert.equal(enter(`${full} RB3P 1`).error, 'You need 28 points, and have 27.');
  assert.equal(enter('K1GGS4/PPPP5/R8/9/9/9/9/9/8k b RB9P 1').error, 'You need 10 other pieces in the far three ranks, and have 8.');
  assert.equal(enter('9/9/9/K8/9/9/9/9/8k b - 1').error, 'Your king has to be in the far three ranks first.');
  assert.equal(enter('K1GGSS2r/P1PPPP3/9/R8/9/9/9/9/8k b RB9P 1').error, 'You need 10 other pieces in the far three ranks, and have 9.');
  assert.equal(enter('Kr2SS3/PPPPPPPP1/9/R8/9/9/9/9/8k b RB9P 1').error, 'You can’t while your king is in check.');
  // The second player needs one point less.
  const second = at('8K/9/9/9/9/9/r8/ppppp4/k1ggss3 w rb3p 1');
  ended(go(second, 'enter').state, 'entered', 's1');
  assert.ok(game.getLegalMoves(second, 's1').some((m: any) => m.kind === 'enter'));
  assert.equal(game.getLegalMoves(at(`${full} RB3P 1`), 's0').some((m: any) => m.kind === 'enter'), false);
});

test('the game is drawn after 500 moves, but never in the middle of a check, and mate comes first', () => {
  const sfen = '4k4/9/9/9/9/9/9/9/R3K4 b - 1';
  assert.equal(play(at(sfen, LONGEST - 2), '9i9h').end, null);
  ended(play({ ...at(sfen, LONGEST), ply: LONGEST }, '9i9h'), 'long', null);
  const checked = play({ ...at(sfen, LONGEST), ply: LONGEST }, '9i9a');
  assert.equal(checked.end, null);
  ended(play(checked, '5a5b'), 'long', null);
  ended(play(at('7lk/7p1/8G/9/9/9/9/9/4K4 b R 1', LONGEST), 'R*1b'), 'checkmate', 's0');
});

test('a player with no move at all loses, and resigning gives the game away', () => {
  ended(play(at('8k/9/6G2/7N1/9/9/9/9/4K4 b - 1'), '3c3b'), 'stuck', 's0');
  const res = go(play(start(), '7g7f'), 'resign');
  assert.deepEqual(res.events, [{ type: 'resigned', seat: 's1' }, { type: 'ended', how: 'resigned', winner: 's0' }]);
  ended(res.state, 'resigned', 's0');
  assert.equal((game.applyMove(res.state, 's0', read('2g2f'), rng) as any).error, 'The game is over, so no more moves can be made.');
});

test('a move is written so that it can only mean one, and says when a promotion was passed up', () => {
  const text = (sfen: string, m: string) => go(at(sfen), m).events[0].text;
  assert.equal(text('4k4/9/9/9/9/9/9/9/3GKG3 b - 1', '6i6h'), 'G-6h');
  assert.equal(text('8k/9/9/9/9/9/9/3G1G3/4K4 b - 1', '6h5h'), 'G6h-5h');
  assert.equal(text('4k4/9/9/6S2/9/9/9/9/4K4 b - 1', '3d3c'), 'S-3c=');
  assert.equal(text('4k4/9/6p2/6S2/9/9/9/9/4K4 b - 1', '3d3c+'), 'Sx3c+');
});

test('a refusal says why', () => {
  const s = start();
  assert.equal((game.applyMove(s, 's1', read('3c3d'), rng) as any).error, 'It is not your turn yet.');
  assert.equal(why(s, '5e5d'), 'There is nothing on that square to move.');
  assert.equal(why(s, '3c3d'), 'That is the other player’s piece.');
  assert.equal(why(s, '7g7e'), 'A pawn can’t go there.');
  assert.equal(why(s, '8h7g'), 'Your own piece stands there.');
  assert.equal(why(s, '8h8h'), 'That piece has nowhere to go yet.');
  assert.equal(why(s, '7g7j'), 'That square is not on the board.');
  for (const bad of [{ kind: 'castle' }, null, [], 7]) assert.equal((game.applyMove(s, 's0', bad as any, rng) as any).error, 'Move or drop one of your pieces.');
  assert.equal(why(at('4r3k/9/9/9/9/9/9/4G4/4K4 b - 1'), '5h4h'), 'That would leave your king in check.');
  assert.equal(why(at('4r3k/9/9/9/9/9/9/9/G3K4 b P 1'), '9i9h'), 'Your king would still be in check.');
  assert.equal(why(at('4r3k/9/9/9/9/9/9/9/G3K4 b P 1'), 'P*8e'), 'Your king would still be in check.');
  assert.ok(go(at('4r3k/9/9/9/9/9/9/9/G3K4 b P 1'), 'P*5h').ok);
});

test('every piece keeps its name whoever has it, and the count of positions is kept back from the table', () => {
  const names = (s: State) => [...s.board.filter(Boolean), ...s.hands.flat()].map((m) => m!.slice(-2)).sort();
  const all = names(start());
  assert.deepEqual([all.length, new Set(all).size], [40, 40]);
  for (let g = 0; g < 10; g++) {
    const pick = createRng(`names-${g}`);
    let s = start();
    while (s.toMove && s.ply < 200) {
      const moves = game.getLegalMoves(s, s.toMove).filter((m: any) => m.kind !== 'resign');
      s = go(s, moves[pick.int(moves.length)]).state;
    }
    assert.deepEqual(names(s), all);
  }
  const { positions: _p, checks: _c, ...shown } = start();
  assert.deepEqual(game.projectView(start(), null), { ...shown, check: false, seen: 1 });
  assert.equal(game.setup({ seats, rng, options: { signs: 'simple' } }).signs, 'simple');
});
