import { test } from 'node:test';
import assert from 'node:assert/strict';
import { admit, createRng, describeProblem, hostOf, optionRuns, type Game } from '@boardgamecommons/core';
import { dominoes, type Line } from '@boardgamecommons/tabletop';
import game, { type State, type View } from '../src/index.ts';
import { settle } from '../src/score.ts';

const rng = createRng('dominoes-test');
const seatsOf = (n: number) => Array.from({ length: n }, (_, i) => `s${i}`);
const fresh = (n = 2, options?: Record<string, string | number | boolean>, seed = 'base') => game.setup({ seats: seatsOf(n), rng: createRng(seed), options });
const view = (st: State, seat: string | null) => game.projectView(st, seat) as View;

/** A line from its tiles, left to right, such as `6-3 3-3 3-1`. */
const lineOf = (text: string): Line => ({ first: 0, tiles: text.split(' ').map((t) => { const [left, right] = t.split('-').map(Number); return { tile: dominoes.id(left, right), left, right }; }) });
/** A hand in play: what each seat holds, the line and the boneyard. s0 is to play. */
function at(hands: string[], line: string, over: Partial<State> & { options?: Record<string, string | number | boolean> } = {}): State {
  const { options, ...rest } = over;
  return { ...fresh(hands.length, options), hands: Object.fromEntries(hands.map((h, i) => [`s${i}`, h ? h.split(' ') : []])), line: line ? lineOf(line) : dominoes.line(), yard: [], must: null, leader: 's0', turn: 's0', ...rest };
}
function ok(st: State, seat: string, move: object) {
  const res = game.applyMove(st, seat, move as never, rng);
  assert.ok(res.ok, res.ok ? '' : res.error);
  return res;
}
function refused(st: State, seat: string, move: unknown): string {
  const res = game.applyMove(st, seat, move as never, rng);
  assert.ok(!res.ok, `${JSON.stringify(move)} should be refused`);
  return res.error;
}
const play = (tile: string, end: string) => ({ kind: 'play', tile, end });
const types = (r: { events: { type: string }[] }) => r.events.map((e) => e.type);

test('the deal: how many tiles each, all of the set, and nobody is shown a hidden one', () => {
  for (const [n, options, each, all] of [[2, {}, 7, 28], [3, {}, 5, 28], [4, {}, 5, 28], [4, { pairs: true }, 7, 28], [2, { nine: true }, 9, 55], [3, { nine: true }, 7, 55], [4, { nine: true }, 7, 55], [4, { nine: true, pairs: true }, 10, 55]] as const) {
    const st = fresh(n, options);
    const tiles = [...Object.values(st.hands).flat(), ...st.yard];
    assert.ok(Object.values(st.hands).every((h) => h.length === each));
    assert.deepEqual([tiles.length, new Set(tiles).size], [all, all]);
    for (const viewer of [...st.seats, null]) {
      const { hand, must, ...rest } = view(st, viewer);
      assert.equal(hand.length, viewer ? each : 0);
      const text = JSON.stringify(rest);
      for (const t of tiles) assert.ok(!text.includes(`"${t}"`), `${t} reached ${viewer}`);
      assert.equal(must, viewer === st.leader ? st.must : null);
      assert.deepEqual([...game.secretsFor!(st, viewer)].sort(), tiles.filter((t) => !hand.includes(t)).sort());
    }
  }
});

test('the first hand begins with the highest double, or the heaviest tile where nobody has one', () => {
  for (let i = 0; i < 40; i++) {
    const st = fresh(2 + (i % 3), {}, `lead:${i}`);
    const doubles = Object.values(st.hands).flat().filter(dominoes.isDouble).sort(dominoes.compare);
    if (doubles.length) assert.equal(st.must, doubles.at(-1));
    assert.ok(st.hands[st.leader].includes(st.must!));
    assert.deepEqual(game.getLegalMoves(st, st.leader), [{ kind: 'lead', tile: st.must }]);
    const other = st.hands[st.leader].find((t) => t !== st.must)!;
    assert.match(refused(st, st.leader, { kind: 'lead', tile: other }), /^The first hand begins with the highest double: yours is \d-\d\.$|heaviest tile/);
  }
  const none = Array.from({ length: 4000 }, (_, i) => fresh(3, {}, `none:${i}`)).find((s) => !Object.values(s.hands).flat().some(dominoes.isDouble));
  assert.ok(none, 'a deal with no double');
  const pips = (t: string) => dominoes.pips([t]);
  assert.equal(pips(none.must!), Math.max(...Object.values(none.hands).flat().map(pips)));
});

test('a tile joins only an end it matches, and turns to do it', () => {
  const st = at(['6-1 4-4', '2-0 5-0'], '6-3 3-4');
  assert.deepEqual(game.getLegalMoves(st, 's0'), [play('4-4', 'right'), play('6-1', 'left')]);
  assert.deepEqual(ok(st, 's0', play('6-1', 'left')).state.line.tiles[0], { tile: '6-1', left: 1, right: 6 });
  assert.equal(refused(st, 's0', play('6-1', 'right')), 'That tile does not fit there: the ends are 6 and 4.');
  assert.equal(refused(st, 's0', play('5-0', 'left')), 'You do not hold that tile.');
  assert.equal(refused(st, 's0', { kind: 'draw' }), 'You have a tile that fits, so you must play one.');
  assert.equal(refused(st, 's0', { kind: 'pass' }), 'You have a tile that fits, so you must play one.');
  assert.equal(refused(st, 's1', play('2-0', 'left')), 'It is not your turn yet.');
  assert.equal(refused(st, 's9', { kind: 'draw' }), 'You are not seated at this table.');
  assert.equal(refused(st, 's0', { kind: 'next' }), 'This hand is still being played.');
  assert.equal(refused(st, 's0', { kind: 'lead', tile: '6-1' }), 'The line has begun: join your tile to one of its ends.');
  for (const junk of [null, 'draw', [], {}, { kind: 'play' }, { kind: 'play', tile: '6-1' }, { kind: 'play', tile: '6-1', end: 'up' }, { kind: 'lead', tile: 3 }]) refused(st, 's0', junk);
  const open = at(['6-1', '4-0'], '');
  assert.equal(refused(open, 's0', play('6-1', 'left')), 'There is no line yet: begin it with any tile.');
  assert.equal(refused(open, 's0', { kind: 'pass' }), 'You begin this hand, so play a tile.');
});

test('a player draws only when nothing fits, one at a time, and the last two tiles stay', () => {
  const st = at(['6-1', '4-0 2-2'], '5-3 3-4', { yard: ['2-0', '1-1', '5-0', '4-1'] });
  assert.deepEqual(game.getLegalMoves(st, 's0'), [{ kind: 'draw' }]);
  assert.equal(refused(st, 's0', { kind: 'pass' }), 'Draw from the boneyard until you can play.');
  const once = ok(st, 's0', { kind: 'draw' });
  assert.equal(once.reveal, true, 'a tile once seen can’t be handed back');
  assert.deepEqual(once.events, [{ type: 'dominoes.draw', seat: 's0' }], 'the others learn only that a tile was drawn');
  assert.equal(once.state.turn, 's0');
  assert.deepEqual(once.state.lacks.s0, [5, 4]);
  let s = once.state;
  while (game.getLegalMoves(s, 's0')[0].kind === 'draw') s = ok(s, 's0', { kind: 'draw' }).state;
  assert.ok(s.yard.length >= 2);
  const dry = at(['6-1', '4-0 2-2'], '5-3 3-4', { yard: ['2-0', '1-1'] });
  assert.deepEqual(game.getLegalMoves(dry, 's0'), [{ kind: 'pass' }]);
  assert.equal(refused(dry, 's0', { kind: 'draw' }), 'The last two tiles stay in the boneyard, so pass.');
  const passed = ok(dry, 's0', { kind: 'pass' }).state;
  assert.deepEqual([passed.turn, passed.passed, passed.lacks.s0], ['s1', ['s0'], [5, 4]]);
  assert.deepEqual(ok(passed, 's1', play('4-0', 'right')).state.passed, []);
});

test('in Block nobody draws', () => {
  const st = at(['6-1', '4-0 2-2'], '5-3 3-4', { yard: ['2-0', '1-1', '5-0', '4-1'], options: { rules: 'block' } });
  assert.deepEqual(game.getLegalMoves(st, 's0'), [{ kind: 'pass' }]);
  assert.equal(refused(st, 's0', { kind: 'draw' }), 'In Block nobody draws. Pass if none of your tiles fits.');
  assert.equal(view(st, 's0').left, 0);
});

test('whoever goes out scores the pips the others hold', () => {
  const st = at(['6-1', '4-0 2-2', '5-5'], '6-3 3-4');
  const res = ok(st, 's0', play('6-1', 'left'));
  assert.deepEqual(types(res), ['dominoes.play', 'dominoes.hand-over']);
  assert.deepEqual(res.state.lastHand, { hand: 1, out: 's0', side: 's0', points: 18, pips: { s0: 0, s1: 8, s2: 10 } });
  assert.deepEqual(res.state.scores, { s0: 18, s1: 0, s2: 0 });
  assert.deepEqual(res.events[1].tiles, { s0: [], s1: ['2-2', '4-0'], s2: ['5-5'] }, 'in order, not as they were drawn');
  assert.deepEqual(view(res.state, null).shown, { s0: [], s1: ['2-2', '4-0'], s2: ['5-5'] });
});

// Every tile with a 6 is down or held where it can't be played, so the line is shut at both ends.
const shut = '6-0 0-5 5-6 6-4 4-3 3-6 6-2 2-1';
test('a blocked hand ends at once, and the fewest pips win what the others hold less their own', () => {
  const st = at(['6-1 3-2', '5-4 4-0', '5-5 5-1'], shut, { options: { rules: 'block' } });
  const res = ok(st, 's0', play('6-1', 'right'));
  assert.deepEqual(types(res), ['dominoes.play', 'dominoes.hand-over']);
  // 5 against 13 and 16.
  assert.deepEqual(res.state.lastHand, { hand: 1, out: null, side: 's0', points: 24, pips: { s0: 5, s1: 13, s2: 16 } });
  assert.equal(res.reveal, true);
});

test('a blocked hand with two level lowest scores nobody, and the next player round begins', () => {
  const st = at(['6-1 3-2', '4-1', '5-5'], shut, { options: { rules: 'block' }, leader: 's2' });
  let s = ok(st, 's0', play('6-1', 'right')).state;
  assert.deepEqual([s.lastHand!.side, s.lastHand!.points, s.scores], [null, 0, { s0: 0, s1: 0, s2: 0 }]);
  for (const seat of s.seats) s = ok(s, seat, { kind: 'next' }).state;
  assert.deepEqual([s.handNo, s.leader, s.turn, s.must], [1, 's0', 's0', null]);
  assert.equal(game.getLegalMoves(s, 's0').length, 5, 'and with any tile');
});

test('while a tile may still be drawn the hand is not blocked, and the last draw can block it', () => {
  const st = at(['6-1 3-2', '4-0'], shut, { yard: ['5-5', '4-4', '5-1'] });
  const res = ok(st, 's0', play('6-1', 'right'));
  assert.equal(res.state.phase, 'play');
  const drew = ok(res.state, 's1', { kind: 'draw' });
  assert.deepEqual(types(drew), ['dominoes.draw', 'dominoes.hand-over']);
  assert.equal(drew.state.phase, 'count');
});

test('partners: a blocked hand goes by both hands of a pair, and their lighter hand begins the next', () => {
  // Gold holds 5 + 9 = 14, Silver 9 + 8 = 17.
  const st = at(['6-1 3-2', '5-4', '5-3 1-0', '4-4'], shut, { options: { pairs: true } });
  const res = ok(st, 's0', play('6-1', 'right'));
  assert.deepEqual([res.state.lastHand!.side, res.state.lastHand!.points, res.state.scores], ['Gold', 3, { Gold: 3, Silver: 0 }]);
  let s = res.state;
  for (const seat of s.seats) s = ok(s, seat, { kind: 'next' }).state;
  assert.equal(s.leader, 's0');
  // Going out scores the other pair's pips and leaves your partner's out of it.
  const out = ok(at(['6-1', '5-4', '5-3 1-0', '4-4'], '6-3 3-4', { options: { pairs: true } }), 's0', play('6-1', 'left'));
  assert.deepEqual(out.state.scores, { Gold: 17, Silver: 0 });
  assert.equal(game.teamChat, undefined, 'partners may not talk in private');
  assert.equal(ok(at(['6-1 0-0', '5-4', '5-3', '4-4'], '6-3 3-4', { options: { pairs: true } }), 's0', play('6-1', 'left')).reveal, true, 'a partner has seen the tile');
});

test('a tile may be taken back only by a player alone, and only while somebody could still draw', () => {
  const reveal = (hands: string[], over: Parameters<typeof at>[2]) => ok(at(hands, shut, over), 's0', play('6-1', 'right')).reveal;
  const yard = ['5-5', '4-4', '5-1'];
  // Whether anyone holds a tile that fits decides if the hand goes on, so it must not decide what may be taken back.
  for (const [fits, other] of [[true, '5-4 1-0'], [false, '5-4 4-0']] as const) {
    assert.equal(reveal(['6-1 3-2', other], { yard }), undefined, 'three left, so one may be drawn');
    assert.equal(reveal(['6-1 3-2', other], { yard: yard.slice(1) }), true, `the last two stay, fits ${fits}`);
    assert.equal(reveal(['6-1 3-2', other], { yard, options: { rules: 'block' } }), true, `Block, fits ${fits}`);
  }
});

test('Fives: the ends score when they add up to a multiple of five, and a double at an end counts twice', () => {
  const fives = { options: { rules: 'fives' } };
  const scored = (hands: string[], line: string, move: object) => ok(at(hands, line, fives), 's0', move).state.scores.s0;
  const rest = '0-0';
  assert.equal(scored([`6-4 ${rest}`, '1-0'], '', { kind: 'lead', tile: '6-4' }), 10);
  assert.equal(scored([`5-5 ${rest}`, '1-0'], '', { kind: 'lead', tile: '5-5' }), 10, 'a tile alone counts once');
  assert.equal(scored([`5-0 ${rest}`, '1-0'], '5-5', play('5-0', 'left')), 10, 'the double is an end now, and counts both halves');
  assert.equal(scored([`4-4 ${rest}`, '1-0'], '2-3 3-4', play('4-4', 'right')), 10);
  assert.equal(scored([`6-3 ${rest}`, '1-0'], '2-3', play('6-3', 'right')), 0);
  assert.equal(scored([`6-6 ${rest}`, '1-0'], '4-4 4-6', play('6-6', 'right')), 20);
});

test('Fives: what is left is rounded to the nearest five, and the match can be won in the middle of a hand', () => {
  assert.deepEqual([12, 13, 17, 18].map((n) => settle({ a: 0, b: n }, 'a', 'fives').points), [10, 15, 15, 20]);
  const st = { ...at(['6-4 0-0', '1-0'], '', { options: { rules: 'fives', target: 50 } }), scores: { s0: 40, s1: 45 } };
  const res = ok(st, 's0', { kind: 'lead', tile: '6-4' });
  assert.deepEqual(types(res), ['dominoes.play', 'dominoes.scored', 'dominoes.game-over']);
  assert.deepEqual(game.outcome(res.state), { winners: ['s0'], scores: { s0: 50, s1: 45 } });
  assert.equal(view(res.state, 's1').shown, null, 'the hand is not over, so nobody shows theirs');
  assert.ok(game.secretsFor!(res.state, 's1').includes('0-0'));
  assert.equal(refused(res.state, 's1', { kind: 'pass' }), 'The game is over, so no more tiles can be played.');
});

test('everyone looks at the tiles left, and the next hand waits until all are ready', () => {
  let st = ok(at(['6-1', '4-0 2-2', '5-5'], '6-3 3-4'), 's0', play('6-1', 'left')).state;
  assert.deepEqual(game.activeSeats(st), ['s0', 's1', 's2']);
  assert.equal(refused(st, 's1', { kind: 'pass' }), 'This hand is over. The next is dealt once everyone is ready.');
  st = ok(st, 's2', { kind: 'next' }).state;
  assert.equal(refused(st, 's2', { kind: 'next' }), 'You are ready. The next hand is dealt once everyone is.');
  assert.deepEqual(game.getLegalMoves(st, 's2'), []);
  st = ok(st, 's0', { kind: 'next' }).state;
  const res = ok(st, 's1', { kind: 'next' });
  assert.deepEqual(res.events, [{ type: 'dominoes.deal', hand: 2, leader: 's0' }]);
  assert.deepEqual([res.state.leader, res.state.phase, res.state.scores.s0, view(res.state, null).shown], ['s0', 'play', 18, null]);
});

test('partners win together', () => {
  const st = { ...at(['6-1', '5-4', '5-3 1-0', '4-4'], '6-3 3-4', { options: { pairs: true, target: 50 } }), scores: { Gold: 40, Silver: 30 } };
  const end = game.outcome(ok(st, 's0', play('6-1', 'left')).state)!;
  assert.deepEqual(end.winners, ['s0', 's2']);
  assert.deepEqual(end.teamScores, { Gold: 57, Silver: 30 });
  assert.deepEqual(game.teams!(fresh(4)), {});
  assert.deepEqual(game.teams!(fresh(4, { pairs: true })), { s0: 'Gold', s1: 'Silver', s2: 'Gold', s3: 'Silver' });
});

test('admission: every option, random play and no leaks', async () => {
  for (const n of [2, 3, 4]) {
    const { runs } = optionRuns(game as unknown as Game);
    const { problems, moves } = await admit(hostOf(game as unknown as Game), seatsOf(n), { matches: runs.length, moves: 400, runs });
    assert.deepEqual(problems.map(describeProblem), []);
    assert.ok(moves > 1000);
  }
});
