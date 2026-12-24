import { test } from 'node:test';
import assert from 'node:assert/strict';
import { admit, createRng, describeProblem, hostOf, optionRuns, optionsProblem, type Game } from '@boardgamecommons/core';
import cribbage, { type Move, type State, type View } from '../src/index.ts';

const table = (n: number) => ['s0', 's1', 's2', 's3'].slice(0, n);
const rng = createRng('cribbage-test');
const fresh = (n = 2, options?: Record<string, string | boolean>) => cribbage.setup({ seats: table(n), rng: createRng('base'), options });
const view = (st: State, seat: string | null) => cribbage.projectView(st, seat) as View;
const cards = (s: string) => (s ? s.split(' ') : []);

/** A state in play. s0 deals, so s1 leads. `laid` cards were played in counts that are over. */
function playing(hands: string[], over: Partial<State> & { laid?: string[]; crib?: string } = {}): State {
  const { laid = [], crib = '', ...rest } = over;
  const seats = table(hands.length);
  const base = fresh(hands.length);
  const zones: State['zones'] = { 'crib:deck': cards(crib) };
  seats.forEach((s, i) => ((zones[`hand:${s}`] = cards(hands[i])), (zones[`laid:${s}`] = cards(laid[i] ?? '')), (zones[`crib:${s}`] = [])));
  return { ...base, phase: 'play', dealer: 's0', starter: 'KD', turn: 's1', ...rest, zones };
}
function ok(st: State, seat: string, move: Move) {
  const res = cribbage.applyMove(st, seat, move, rng);
  assert.ok(res.ok, res.ok ? '' : res.error);
  return res;
}
function refused(st: State, seat: string, move: unknown): string {
  const res = cribbage.applyMove(st, seat, move as Move, rng);
  assert.ok(!res.ok, `${JSON.stringify(move)} should be refused`);
  return res.error;
}
const play = (card: string): Move => ({ kind: 'play', card });
const said = (points: number): Move => ({ kind: 'claim', points });
const call = (points: number): Move => ({ kind: 'call', points });
/** Plays cards as `s1 7C, s0 8D` and gives the last result. */
function run(st: State, moves: string) {
  let res = { state: st, events: [] as unknown[] } as unknown as ReturnType<typeof ok>;
  for (const m of moves.split(', ')) res = ok(res.state, m.slice(0, 2), play(m.slice(3)));
  return res;
}
const types = (res: { events: { type: string }[] }) => res.events.map((e) => e.type.slice(9));

test('the deal: six cards for two, five and one to the crib for three, five for two pairs', () => {
  for (const [n, size, deck] of [[2, 6, 0], [3, 5, 1], [4, 5, 0]]) {
    const st = fresh(n);
    assert.deepEqual(table(n).map((s) => st.zones[`hand:${s}`].length), Array(n).fill(size));
    assert.equal(st.zones['crib:deck'].length, deck);
    assert.deepEqual(cribbage.activeSeats(st), table(n), 'everyone throws at once');
  }
  assert.deepEqual(cribbage.teams!(fresh(4)), { s0: 'Gold', s1: 'Silver', s2: 'Gold', s3: 'Silver' });
  assert.deepEqual(cribbage.teams!(fresh(3)), {});
});

test('the crib is hidden from everyone until it is counted, and no state holds the starter before the cut', () => {
  for (const n of [2, 3, 4]) {
    let st = fresh(n);
    const throwing = n === 2 ? 2 : 1;
    for (const s of table(n)) {
      assert.equal(st.starter, null);
      st = ok(st, s, { kind: 'discard', cards: st.zones[`hand:${s}`].slice(0, throwing) }).state;
    }
    assert.equal(st.phase, 'play');
    const crib = [...table(n).flatMap((s) => st.zones[`crib:${s}`]), ...st.zones['crib:deck']];
    assert.equal(crib.length, 4);
    assert.ok(!Object.values(st.zones).flat().includes(st.starter!), 'the starter is a card nobody has');
    for (const viewer of [...table(n), null]) {
      const text = JSON.stringify(view(st, viewer));
      for (const c of crib) assert.equal(text.includes(`"${c}"`), viewer !== null && st.zones[`crib:${viewer}`].includes(c), `${c} for ${viewer}`);
    }
  }
});

test('throwing to the crib needs the right number of your own cards, once', () => {
  const st = fresh(2);
  const mine = st.zones['hand:s0'];
  assert.match(refused(st, 's0', { kind: 'discard', cards: [mine[0]] }), /two different cards/);
  assert.match(refused(st, 's0', { kind: 'discard', cards: [mine[0], mine[0]] }), /two different cards/);
  assert.match(refused(st, 's0', { kind: 'discard', cards: [mine[0], st.zones['hand:s1'][0]] }), /do not hold/);
  assert.match(refused(st, 's0', play(mine[0])), /chooses cards for the crib first/);
  const next = ok(st, 's0', { kind: 'discard', cards: mine.slice(0, 2) }).state;
  assert.match(refused(next, 's0', { kind: 'discard', cards: mine.slice(2, 4) }), /already chosen/);
});

test('a jack for a starter gives the dealer two', () => {
  let heels = 0;
  for (let i = 0; i < 60; i++) {
    let st = cribbage.setup({ seats: table(2), rng: createRng(`heels:${i}`) });
    const r = createRng(`cut:${i}`);
    for (const s of table(2)) {
      const res = cribbage.applyMove(st, s, { kind: 'discard', cards: st.zones[`hand:${s}`].slice(0, 2) }, r);
      assert.ok(res.ok);
      st = res.state;
    }
    const jack = st.starter![0] === 'J';
    assert.equal(st.scores[st.dealer], jack ? 2 : 0);
    if (jack) heels++;
  }
  assert.ok(heels > 0);
});

test('go is said for a player who cannot play, and the last card scores one', () => {
  // 10, 20, 30: s0 has no ace, s1 has none either.
  const st = playing(['KH 5H', 'QC 9C'], { laid: ['2H', '2C'] });
  let res = run(st, 's1 QC, s0 KH, s1 9C');
  assert.deepEqual(types(res), ['play', 'go', 'scored'], 's0 goes, s1 takes the last card');
  assert.deepEqual(res.state.scores, { s0: 0, s1: 1 });
  assert.equal(view(res.state, null).count, 0);
  assert.deepEqual(cribbage.activeSeats(res.state), ['s0']);
  res = run(playing(['KH AH', 'QC 10C'], { laid: ['2H 3H', '2C 3C'], crib: '2D 4D 6D 8S' }), 's1 QC, s0 KH, s1 10C');
  assert.deepEqual(cribbage.activeSeats(res.state), ['s0'], 'an ace still fits');
  res = run(res.state, 's0 AH');
  assert.equal(res.state.scores.s0 > 0, true);
  assert.ok(res.events.some((e) => e.type === 'cribbage.scored' && (e as { points?: number }).points === 2 && (e as { as?: string }).as === 'play'), 'thirty-one is two');
  assert.ok(!res.events.some((e) => (e as { as?: string }).as === 'last'), 'and not one more for the last card');
});

test('a card that makes another player say go cannot be taken back', () => {
  const res = ok(playing(['KH QH', '9C 2C'], { pile: [{ seat: 's0', card: 'KS' }, { seat: 's1', card: '5S' }] }), 's1', { kind: 'play', card: '9C' });
  assert.ok(res.events.some((e) => e.type === 'cribbage.go' && e.seat === 's0'));
  assert.equal(res.reveal, true);
  assert.equal(ok(playing(['KH QH', '9C 2C']), 's1', { kind: 'play', card: '2C' }).reveal, true, 'nor any other');
});

test('a card may not take the count past 31', () => {
  const st = run(playing(['KH 5H', 'QC 9C AC'], {}), 's1 QC, s0 KH, s1 9C').state;
  assert.equal(view(st, null).count, 29);
  assert.deepEqual(cribbage.activeSeats(st), ['s1'], 's0 cannot go under 31, so s1 plays on');
  const full = playing(['KH 5H', 'QC 9C 2C'], {});
  assert.match(refused(run(full, 's1 QC, s0 KH, s1 9C').state, 's0', play('5H')), /not your turn/);
  const over = playing(['KH 5H 2H', 'QC 9C'], {});
  assert.match(refused(run(over, 's1 QC, s0 KH, s1 9C').state, 's0', play('5H')), /past 31/);
});

test('hands count from the dealer’s left, then the dealer, then the crib, and everyone goes on together', () => {
  const st = playing(['', '6C'], { laid: ['5C 5D 5H JD', '7C 8C 9H'], crib: '2C 4C 6D 8S', starter: '5S', pile: [], turn: 's1' });
  const res = ok(st, 's1', play('6C'));
  const { counts } = res.state;
  assert.deepEqual(counts.map((c) => [c.seat, c.crib, c.points]), [['s1', false, 9], ['s0', false, 28], ['s0', true, 7]]);
  assert.deepEqual(res.state.scores, { s0: 35, s1: 10 }, 's1 also had the last card');
  assert.equal(res.reveal, true);
  assert.deepEqual(view(res.state, null).crib, ['2C', '4C', '6D', '8S']);
  assert.deepEqual(cribbage.activeSeats(res.state), ['s0', 's1']);
  const one = ok(res.state, 's1', { kind: 'next' }).state;
  assert.deepEqual(cribbage.activeSeats(one), ['s0']);
  const next = ok(one, 's0', { kind: 'next' }).state;
  assert.equal(next.phase, 'discard');
  assert.equal(next.dealer, 's1');
  assert.deepEqual(next.scores, { s0: 35, s1: 10 });
});

test('the first to reach the target wins at once, before the other hands are counted', () => {
  const st = playing(['', '6C'], { laid: ['5C 5D 5H JD', '7C 8C 9H'], crib: '2C 4C 6D 8S', starter: '5S', scores: { s0: 118, s1: 112 } });
  const { state, events } = ok(st, 's1', play('6C'));
  assert.deepEqual(cribbage.outcome(state), { winners: ['s1'], scores: { s0: 118, s1: 121 } });
  assert.equal(state.counts.length, 1);
  assert.equal(events.at(-1)!.type, 'cribbage.game-over');
  assert.equal(view(state, 's1').crib, null, 'an uncounted crib stays face down');
  assert.deepEqual(cribbage.activeSeats(state), []);
  assert.match(refused(state, 's0', { kind: 'next' }), /over/);
});

test('two pairs peg together', () => {
  const st = playing(['8H', '7C', '3H', '4D'], { laid: ['2H 2C 2D', '9C 9D 9H', 'KH QH JH', 'AH AC AS'], scores: { Gold: 40, Silver: 60 } });
  assert.deepEqual(run(st, 's1 7C, s2 3H, s3 4D').state.scores, { Gold: 40, Silver: 60 });
  const out = ok(playing(['8H 8C', '7C', '7H', '4D'], { scores: { Gold: 119, Silver: 60 }, turn: 's0', pile: [{ seat: 's3', card: '7D' }] }), 's0', play('8H')).state;
  assert.deepEqual(cribbage.outcome(out), { winners: ['s0', 's2'], teamScores: { Gold: 121, Silver: 60 } });
});

/** s1's hand is worth 9 (7 8 9 6 with a five: two fifteens and a run of five). */
const claiming = (n = 2) =>
  playing(Array(n).fill(''), {
    laid: ['5C 5D 5H JD', '6C 7C 8C 9H', 'KC QC JC 2S', '3C 3D 3H KS'].slice(0, n),
    crib: '2C 4C 6D 8S',
    starter: '5S',
    phase: 'claim',
    turn: null,
    house: { target: 121, muggins: true },
  });

test('muggins: a claim that everyone lets stand scores what was said', () => {
  const st = claiming();
  assert.deepEqual(cribbage.activeSeats(st), ['s1']);
  assert.match(refused(st, 's0', said(9)), /./);
  const claimed = ok(st, 's1', said(9));
  assert.deepEqual(claimed.state.scores, { s0: 0, s1: 9 });
  assert.deepEqual(cribbage.activeSeats(claimed.state), ['s0']);
  const next = ok(claimed.state, 's0', call(9)).state;
  assert.deepEqual(next.counts[0].muggins, null);
  assert.deepEqual(next.scores, { s0: 0, s1: 9 });
  assert.deepEqual(view(next, null).showing, { seat: 's0', crib: false });
});

test('muggins: missed points go to whoever sees them, and calling too many wins nothing', () => {
  const claimed = ok(claiming(), 's1', said(6)).state;
  assert.match(refused(claimed, 's0', call(5)), /claimed 6/);
  assert.deepEqual(ok(claimed, 's0', call(9)).state.scores, { s0: 3, s1: 6 });
  assert.deepEqual(ok(claimed, 's0', call(8)).state.scores, { s0: 2, s1: 6 });
  assert.deepEqual(ok(claimed, 's0', call(10)).state.scores, { s0: 0, s1: 6 });
});

test('muggins: a claim of too many is put right, and the difference goes to the next side round', () => {
  const { state } = ok(claiming(3), 's1', said(12));
  assert.deepEqual(state.scores, { s0: 0, s1: 9, s2: 3 });
  assert.deepEqual(state.counts[0].muggins, { seat: 's2', points: 3 });
  assert.equal(state.phase, 'claim', 'and the next hand is up');
});

test('muggins: a claim of the crib that wins the game leaves it on show', () => {
  let st = claiming();
  while (!view(st, null).showing!.crib) st = ok(st, cribbage.activeSeats(st)[0], st.phase === 'claim' ? said(0) : call(0)).state;
  const worth = 29;
  const res = ok({ ...st, scores: { ...st.scores, s0: 120 } }, 's0', said(worth));
  assert.equal(res.state.phase, 'over');
  assert.equal(res.state.claim, null);
  assert.ok(res.state.counts.at(-1)!.crib);
  assert.equal(view(res.state, 's1').crib!.length, 4);
  assert.ok(res.events.some((e) => e.type === 'cribbage.counted'));
});

test('muggins: nobody learns that a claim was short, or what another player answered, until all have', () => {
  const claimed = ok(claiming(3), 's1', said(6));
  assert.ok(!JSON.stringify(claimed.events).includes('9,') && !claimed.events.some((e) => e.type === 'cribbage.counted'));
  const one = ok(claimed.state, 's2', call(9));
  assert.deepEqual(one.events, [{ type: 'cribbage.answered', seat: 's2' }]);
  assert.equal(view(one.state, 's2').myCall, 9);
  for (const viewer of ['s0', 's1', null]) {
    const v = view(one.state, viewer);
    assert.equal(v.myCall, null);
    assert.equal(v.called.s2, true);
    const other = view(ok(claimed.state, 's2', call(6)).state, viewer);
    assert.deepEqual(v, other, `${viewer} cannot tell a 9 from a 6`);
  }
  // Both see it: the first round from the owner takes it.
  assert.deepEqual(ok(one.state, 's0', call(9)).state.scores, { s0: 0, s1: 6, s2: 3 });
  // A higher number that is wrong does not beat a lower one that is right.
  assert.deepEqual(ok(one.state, 's0', call(14)).state.scores, { s0: 0, s1: 6, s2: 3 });
});

test('muggins: a partner has no say, and the crib opens only when it is claimed', () => {
  let st = claiming(4);
  st = ok(st, 's1', said(9)).state;
  assert.deepEqual(cribbage.activeSeats(st).sort(), ['s0', 's2'], 's3 is the owner’s partner');
  let guard = 0;
  while (st.phase !== 'show') {
    assert.equal(view(st, 's2').crib !== null, st.counts.length >= 4);
    const [s] = cribbage.activeSeats(st);
    st = ok(st, s, st.phase === 'claim' ? said(0) : call(st.claim!)).state;
    assert.ok(guard++ < 30);
  }
  assert.equal(st.counts.length, 5);
});

test('a host accepts the options as declared', () => assert.equal(optionsProblem(cribbage.options, cribbage.minSeats, cribbage.maxSeats), null));

test('every malformed move is refused with a reason and never throws', () => {
  for (const st of [fresh(2), claiming(), playing(['5H', '6H'])])
    for (const move of [null, undefined, 'play', 7, [], {}, { kind: 'jump' }, { kind: 'discard' }, { kind: 'discard', cards: 'AC' }, { kind: 'discard', cards: ['ZZ', 'AC'] }, { kind: 'play' }, play('ZZ'), said(30), said(-1), said(1.5), { kind: 'claim', points: '3' }, { kind: 'call' }])
      assert.ok(refused(st, 's1', move).length > 8);
});

for (const n of [2, 3, 4])
  test(`random matches for ${n} with every pair of options leak nothing, replay the same and never stick`, async () => {
    const runs = optionRuns(cribbage).runs.map((r) => ({ ...r, seats: n }));
    const { problems, moves } = await admit(hostOf(cribbage as unknown as Game), table(n), { matches: Math.max(runs.length, 6), moves: 600, runs });
    assert.deepEqual(problems.map(describeProblem), []);
    assert.ok(moves > 400);
  });
