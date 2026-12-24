// Chess's rules against known answers: how many ways a game can go, a famous game with its published moves, and every way one can end.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createRng, type Game } from '@boardgamecommons/core';
import { becomes as becoming, Board, from, fromFen, name, START, to } from '../src/board.ts';
import rules, { boardOf, KINDS, type Ending, type State } from '../src/index.ts';

const game = rules as unknown as Game<any, any, any>;
const seats = ['s0', 's1'];
const rng = createRng('chess-test');
const start = (): State => game.setup({ seats, rng });

/** A game under way, from a position in Forsyth-Edwards notation. Each man's home is the square he stands on. */
function at(fen: string): State {
  const [rows, turn, castling, passing, quiet = '0'] = fen.split(' ');
  const cells: (string | null)[] = [];
  for (const c of rows.replaceAll('/', '')) {
    if (c >= '1' && c <= '8') cells.push(...Array(Number(c)).fill(null));
    else cells.push(`${c}${'abcdefgh'[cells.length % 8]}${8 - (cells.length >> 3)}`);
  }
  const black = turn === 'b';
  const s: State = {
    ...start(), board: { w: 8, h: 8, cells }, toMove: black ? 's1' : 's0', castling: castling === '-' ? '' : castling, passing: passing === '-' ? null : passing, quiet: Number(quiet), ply: black ? 101 : 100,
  };
  return { ...s, positions: [boardOf(s).key] };
}
const move = (m: string, becomes?: string) => ({ kind: 'move', from: m.slice(0, 2), to: m.slice(2, 4), ...(becomes ? { becomes } : {}) });
const go = (s: State, m: any) => game.applyMove(s, s.toMove!, typeof m === 'string' ? move(m) : m, rng) as any;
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
const kinds = (s: State) => game.getLegalMoves(s, s.toMove!).map((m: any) => m.kind).filter((k: string) => k !== 'move');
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
  for (const [fen, known] of [
    [START, [20, 400, 8902, 197281]],
    // The usual test position: castling, taking in passing, pins and promotion at once.
    ['r3k2r/p1ppqpb1/bn2pnp1/3PN3/1p2P3/2N2Q1p/PPPBBPPP/R3K2R w KQkq - 0 1', [48, 2039, 97862]],
    // A king and a pawn that would open a row by taking in passing.
    ['8/2p5/3p4/KP5r/1R3p1k/8/4P1P1/8 w - - 0 1', [14, 191, 2812, 43238]],
    // Pawns about to be promoted on both sides.
    ['n1n5/PPPk4/8/8/8/8/4Kppp/5N1N b - - 0 1', [24, 496, 9483, 182838]],
  ] as const) {
    const b = fromFen(fen);
    assert.deepEqual(known.map((_, i) => ways(b, i + 1)), known, fen);
  }
});

test('a position has one number, however it was reached, and taking moves back restores it', () => {
  const sums = (b: Board) => [b.key, b.early, b.late, b.fight, b.castling, b.passed, b.quiet];
  for (let g = 0; g < 30; g++) {
    const pick = createRng(`key-${g}`);
    let s = start();
    const b = fromFen(START);
    const before: number[][] = [];
    for (let n = 0; n < 120 && s.toMove; n++) {
      before.push(sums(b));
      const legal = b.legal();
      const m = legal[pick.int(legal.length)];
      const becomes = becoming(m) ? KINDS[becoming(m)] : undefined;
      assert.ok(b.play(m));
      s = go(s, move(name(from(m)) + name(to(m)), becomes)).state;
      const fresh = boardOf(s);
      if (b.passed >= 0 && fresh.passed < 0) b.settle();
      assert.deepEqual(sums(b), sums(fresh), `game ${g}, move ${n}`);
      assert.equal(s.positions.at(-1), b.key);
    }
    while (before.length) {
      b.back();
      assert.deepEqual(sums(b), before.pop());
    }
  }
});

test('a famous game plays through to mate, with the moves as they were published', () => {
  // Paul Morphy against the Duke of Brunswick and Count Isouard, Paris 1858.
  const published = 'e4 e5 Nf3 d6 d4 Bg4 dxe5 Bxf3 Qxf3 dxe5 Bc4 Nf6 Qb3 Qe7 Nc3 c6 Bg5 b5 Nxb5 cxb5 Bxb5+ Nbd7 O-O-O Rd8 Rxd7 Rxd7 Rd1 Qe6 Bxd7+ Nxd7 Qb8+ Nxb8 Rd8#'.split(' ');
  let s = start();
  const san: string[] = [];
  for (const m of 'e2e4 e7e5 g1f3 d7d6 d2d4 c8g4 d4e5 g4f3 d1f3 d6e5 f1c4 g8f6 f3b3 d8e7 b1c3 c7c6 c1g5 b7b5 c3b5 c6b5 c4b5 b8d7 e1c1 a8d8 d1d7 d8d7 h1d1 e7e6 b5d7 f6d7 b3b8 d7b8 d1d8'.split(' ')) {
    const res = go(s, m);
    assert.ok(res.ok, `${m}: ${res.error}`);
    san.push(res.events.find((e: any) => e.type === 'moved').san);
    s = res.state;
  }
  assert.deepEqual(san, published);
  ended(s, 'checkmate', 's0');
  assert.equal(s.taken.length, 12);
});

test('castling moves both men, who keep their names, and is refused with a reason', () => {
  const open = at('r3k2r/pppppppp/8/8/8/8/PPPPPPPP/R3K2R w KQkq -');
  const short = go(open, 'e1g1');
  assert.deepEqual([short.events[0].san, short.events[0].castled, short.state.castling], ['O-O', 'king', 'kq']);
  assert.deepEqual(short.state.board.cells.slice(56), ['Ra1', null, null, null, null, 'Rh1', 'Ke1', null]);
  const long = go(short.state, 'e8c8').state;
  assert.deepEqual(long.board.cells.slice(0, 5), [null, null, 'ke8', 'ra8', null]);
  assert.equal(long.castling, '');

  const moved = 'You can’t castle there: the king or that rook has moved.';
  assert.equal(why(play(open, 'h1g1 a7a6 g1h1 a6a5'), 'e1g1'), moved);
  assert.ok(go(play(open, 'h1g1 a7a6 g1h1 a6a5'), 'e1c1').ok, 'the other rook has not moved');
  assert.equal(why(play(open, 'e1d1 a7a6 d1e1 a6a5'), 'e1c1'), moved);
  assert.equal(why(play(start(), 'g1f3 a7a6'), 'e1g1'), 'You can’t castle: something stands between the king and the rook.');
  assert.equal(why(at('4k3/8/8/8/8/8/8/RN2K3 w Q -'), 'e1c1'), 'You can’t castle: something stands between the king and the rook.');
  assert.equal(why(at('4k3/8/8/8/4r3/8/8/4K2R w K -'), 'e1g1'), 'You can’t castle out of check.');
  assert.equal(why(at('4k3/8/8/8/5r2/8/8/4K2R w K -'), 'e1g1'), 'You can’t castle through a square that is attacked.');
  assert.equal(why(at('4k3/8/8/8/6r1/8/8/4K2R w K -'), 'e1g1'), 'That would leave your king in check.');
  assert.ok(go(at('4k3/8/8/8/1r6/8/8/R3K3 w Q -'), 'e1c1').ok, 'only the rook crosses an attacked square');
  assert.equal(go(at('1r2k2r/8/8/8/8/8/6B1/4K3 w k -'), 'g2h1').state.castling, 'k');
  assert.equal(go(at('4k2r/8/8/3B4/8/8/8/4K3 w k -'), 'd5h1').ok, true);
  assert.equal(go(at('4k2r/8/8/8/4B3/8/8/4K2R w Kk -'), 'h1h8').state.castling, '', 'a rook that is taken can’t castle');
});

test('a pawn is taken in passing on the very next move, and never when that opens a check', () => {
  const s = play(start(), 'e2e4 a7a6 e4e5 d7d5');
  assert.equal(s.passing, 'd6');
  const res = go(s, 'e5d6');
  assert.deepEqual([res.events[0].san, res.events[0].taken, res.events[0].passing], ['exd6', 'pawn', true]);
  assert.deepEqual([res.state.board.cells[27], res.state.taken], [null, ['pd7']]);
  assert.equal(why(play(s, 'h2h3 a6a5'), 'e5d6'), 'A pawn can’t go there.');
  assert.equal(play(start(), 'e2e4').passing, null, 'nobody could take it');

  // Both pawns would leave the king's row at once.
  const pinned = at('4k3/2p5/8/KP5r/8/8/8/8 b - -');
  const after = go(pinned, 'c7c5').state as State;
  assert.equal(after.passing, null, 'the rules forbid taking it, so the position is the same as without');
  assert.equal(why(after, 'b5c6'), 'A pawn can’t go there.');
});

test('a pawn on the far side is promoted, and must be told to what', () => {
  const s = at('3r3k/4P3/8/8/8/8/8/4K3 w - -');
  assert.equal(why(s, 'e7e8'), 'Choose what the pawn becomes.');
  assert.equal(why(s, move('e7e8', 'king')), 'Choose what the pawn becomes.');
  assert.equal(why(s, move('e1e2', 'queen')), 'Only a pawn that reaches the far side becomes something else.');
  const res = go(s, move('e7d8', 'queen'));
  assert.deepEqual([res.events[0].san, res.events[0].becomes, res.events[0].taken, res.state.board.cells[3]], ['exd8=Q+', 'queen', 'rook', 'Qe7']);
  assert.equal(go(s, move('e7e8', 'knight')).events[0].san, 'e8=N');
  assert.equal(go(at('4k3/8/8/8/8/8/3p4/6K1 b - -'), move('d2d1', 'rook')).state.board.cells[59], 'rd2');
});

test('mate, stalemate and too little left end the game', () => {
  ended(play(start(), 'f2f3 e7e5 g2g4 d8h4'), 'checkmate', 's1');
  ended(play(at('k7/8/1K6/8/8/8/8/2Q5 w - -'), 'c1c7'), 'stalemate', null);
  ended(play(at('4k3/8/8/8/8/8/3p4/4K3 w - -'), 'e1d2'), 'dead', null);
  const after = (fen: string) => play(at(fen), 'a1a2').end?.how;
  assert.equal(after('4k3/8/8/8/8/8/8/K5N1 w - -'), 'dead', 'a knight');
  assert.equal(after('4k3/8/8/8/8/8/8/K5B1 w - -'), 'dead', 'a bishop');
  assert.equal(after('2b1k3/8/8/8/8/8/8/K4B2 w - -'), 'dead', 'bishops on one colour');
  assert.equal(after('5bk1/8/8/8/8/8/8/K4B2 w - -'), undefined, 'bishops on both colours');
  assert.equal(after('4k3/8/8/8/8/8/8/K4NN1 w - -'), undefined, 'two knights');
  assert.equal(after('4kn2/8/8/8/8/8/8/K5N1 w - -'), undefined, 'a knight each');
  assert.equal(after('4k3/7p/8/8/8/8/8/K7 w - -'), undefined, 'a pawn');
});

const BACK = 'g1f3 g8f6 f3g1 f6g8';
test('a position that comes up three times may be claimed, or by the move that would make it so, and five times ends the game', () => {
  const twice = play(start(), BACK);
  assert.equal(kinds(twice).includes('claim'), false);
  assert.equal(why(twice, { kind: 'claim' }), 'There is no draw to claim yet.');
  const nearly = play(twice, 'g1f3 g8f6 f3g1');
  assert.ok(kinds(nearly).includes('claim'), 'Black’s next move brings it back');
  const thrice = play(nearly, 'f6g8');
  assert.ok(kinds(thrice).includes('claim'));
  const res = go(thrice, { kind: 'claim' });
  assert.deepEqual(res.events, [{ type: 'claimed', seat: 's0', how: 'threefold' }, { type: 'ended', how: 'threefold', winner: null }]);
  ended(res.state, 'threefold', null);
  ended(play(thrice, `${BACK} ${BACK}`), 'fivefold', null);

  // The same men on the same squares, but the first time White could still castle.
  const rook = at('4k3/p7/8/8/8/8/P7/4K2R w K -');
  const still = play(rook, 'h1h2 e8e7 h2h1 e7e8 h1h2 e8e7 h2h1 e7e8');
  assert.equal(new Set(still.positions).size, 5);
  assert.equal(still.positions.filter((k) => k === still.positions.at(-1)).length, 2);
});

test('fifty quiet moves each may be claimed, seventy-five end the game, and mate comes first', () => {
  const fen = (quiet: number) => at(`k7/8/1K6/8/8/8/7R/8 w - - ${quiet}`);
  assert.equal(kinds(fen(98)).includes('claim'), false);
  assert.ok(kinds(fen(99)).includes('claim'), 'the next move makes it fifty');
  ended(go(fen(100), { kind: 'claim' }).state, 'fifty', null);
  assert.equal(play(fen(148), 'h2g2').end, null);
  ended(play(fen(149), 'h2g2'), 'seventy-five', null);
  ended(play(fen(149), 'h2h8'), 'checkmate', 's0');
  assert.equal(play(at('k7/8/1K6/8/8/8/6pR/8 w - - 149'), 'h2g2').quiet, 0, 'taking starts the count again');
});

test('standard notation says which of two alike moved', () => {
  const san = (fen: string, m: string) => go(at(fen), m).events[0].san;
  assert.equal(san('4k3/8/8/8/8/5N2/8/1N2K3 w - -', 'b1d2'), 'Nbd2');
  assert.equal(san('4k3/8/8/R7/8/8/8/R3K3 w - -', 'a1a3'), 'R1a3');
  assert.equal(san('6k1/8/8/8/4Q2Q/8/8/K6Q w - -', 'h4e1'), 'Qh4e1');
  // The other knight is pinned, so there is nothing to tell apart.
  assert.equal(san('4k3/4r3/8/8/8/8/4N3/1N2K3 w - -', 'b1c3'), 'Nc3');
  assert.equal(san('4k3/8/8/3p4/4P3/8/8/4K3 w - -', 'e4d5'), 'exd5');
});

test('a draw is offered before a move, and accepted, or turned down by moving', () => {
  const res = go(start(), { kind: 'offer' });
  assert.deepEqual([res.events, res.state.toMove, res.state.offer], [[{ type: 'offered', seat: 's0' }], 's0', 's0']);
  assert.equal(why(res.state, { kind: 'offer' }), 'Your offer already stands. Now make your move.');
  assert.equal(why(res.state, { kind: 'accept' }), 'Nobody has offered you a draw.');
  const asked = play(res.state, 'e2e4');
  assert.deepEqual(kinds(asked), ['accept', 'resign']);
  assert.equal(why(asked, { kind: 'offer' }), 'They have offered you a draw. Accept it, or play on.');
  ended(go(asked, { kind: 'accept' }).state, 'agreed', null);

  const on = go(asked, 'e7e5');
  assert.deepEqual([on.state.offer, on.events.map((e: any) => e.type).sort()], [null, ['declined', 'moved']]);
  assert.equal(why(on.state, { kind: 'offer' }), 'You offered a draw a short while ago. Play on a little first.');
  let s = on.state as State;
  for (let n = 1; n < 10; n++) {
    assert.equal(kinds(s).includes('offer'), false, `after ${n} moves`);
    const file = 'abcdfgh'[(n - 1) % 7];
    s = play(s, n < 8 ? `${file}2${file}3 ${file}7${file}6` : `${file}3${file}4 ${file}6${file}5`);
  }
  assert.ok(kinds(s).includes('offer'), 'ten moves later');
});

test('resigning gives the game to the other player', () => {
  const res = go(play(start(), 'e2e4'), { kind: 'resign' });
  assert.deepEqual(res.events.map((e: any) => e.type), ['resigned', 'ended']);
  ended(res.state, 'resigned', 's0');
  assert.equal((game.applyMove(res.state, 's0', move('e2e4'), rng) as any).error, 'The game is over, so no more moves can be made.');
});

test('a refusal says why', () => {
  const s = start();
  assert.equal((game.applyMove(s, 's1', move('e7e5'), rng) as any).error, 'It is not your turn yet.');
  assert.equal(why(s, 'e3e4'), 'There is nothing on that square to move.');
  assert.equal(why(s, 'e7e5'), 'That is the other player’s piece.');
  assert.equal(why(s, 'e2e5'), 'A pawn can’t go there.');
  assert.equal(why(s, 'e2e9'), 'That square is not on the board.');
  for (const bad of ['a1a2', { kind: 'castle' }, null]) assert.match((game.applyMove(s, 's0', typeof bad === 'string' ? move(bad) : (bad as any), rng) as any).error, /^(Your own|Move one of)/);
  assert.equal(why(at('4k3/4r3/8/8/8/8/4N3/4K3 w - -'), 'e2c3'), 'That would leave your king in check.');
  assert.equal(why(at('4k3/4r3/8/8/8/8/N7/4K3 w - -'), 'a2b4'), 'Your king would still be in check.');
});

test('every man keeps his name, and nothing but the count of positions is kept back from the table', () => {
  const names = (s: State) => [...s.board.cells.filter(Boolean), ...s.taken].map((m) => (m as string).slice(1)).sort();
  for (let g = 0; g < 20; g++) {
    const pick = createRng(`names-${g}`);
    let s = start();
    const all = names(s);
    while (s.toMove && s.ply < 200) {
      const men = game.getLegalMoves(s, s.toMove).filter((m: any) => m.kind === 'move');
      s = go(s, men[pick.int(men.length)]).state;
    }
    assert.deepEqual(names(s), all);
  }
  const { positions: _p, ...shown } = start();
  assert.deepEqual(game.projectView(start(), null), { ...shown, check: false });
});
