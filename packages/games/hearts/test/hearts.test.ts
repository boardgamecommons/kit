import { test } from 'node:test';
import assert from 'node:assert/strict';
import { join } from 'node:path';
import { createRng } from '@boardgamecommons/core';
import hearts from '../src/index.ts';
import { loadUi } from '../../hex/test/load-model.ts';
import type * as Events from '../ui/events.ts';

const { describeEvent } = (await loadUi(join(import.meta.dirname, '../ui/events.ts'))) as typeof Events;

const SEATS = ['s0', 's1', 's2', 's3'];
const rng = createRng('hearts-test');
const view = (st: any, seat: string | null) => hearts.projectView(st, seat) as any;

/** A play-phase state built from the cards each seat holds; `trick` is led by `leader`. */
function play(hands: Record<string, string[]>, opts: { trick?: string[]; leader?: string; tricksDone?: number; broken?: boolean; won?: Record<string, string[]>; scores?: Record<string, number>; handNo?: number } = {}): any {
  const base: any = hearts.setup({ seats: SEATS, rng: createRng('base') });
  const zones: Record<string, string[]> = { trick: opts.trick ?? [] };
  for (const s of SEATS) {
    zones[`hand:${s}`] = hands[s] ?? [];
    zones[`won:${s}`] = opts.won?.[s] ?? [];
  }
  return { ...base, zones, phase: 'play', leader: opts.leader ?? 's0', tricksDone: opts.tricksDone ?? 1, broken: opts.broken ?? false, scores: opts.scores ?? { s0: 0, s1: 0, s2: 0, s3: 0 }, handNo: opts.handNo ?? 1 };
}
const ok = (st: any, seat: string, card: string) => {
  const res = hearts.applyMove(st, seat, { kind: 'play', card }, rng);
  assert.ok(res.ok, !res.ok ? res.error : '');
  return res as Extract<typeof res, { ok: true }>;
};
const refused = (st: any, seat: string, card: string) => {
  const res = hearts.applyMove(st, seat, { kind: 'play', card }, rng);
  assert.ok(!res.ok, `${card} should be refused`);
  return (res as { error: string }).error;
};

test('setup deals 13 cards to each of four seats, and a spectator sees none', () => {
  const st = hearts.setup({ seats: SEATS, rng });
  for (const s of SEATS) assert.equal(view(st, s).hand.length, 13);
  assert.equal(new Set(SEATS.flatMap((s) => view(st, s).hand)).size, 52);
  assert.deepEqual(view(st, null).hand, []);
  assert.equal(view(st, 's0').passDir, 'left');
  assert.deepEqual(hearts.activeSeats(st), SEATS);
});

test('pass: batch three-card pass per seat, cards move left on the fourth, which reveals', () => {
  let st: any = hearts.setup({ seats: SEATS, rng });
  const picked: Record<string, string[]> = {};
  for (const s of SEATS) {
    const move = hearts.getLegalMoves(st, s)[0] as any;
    assert.equal(move.kind, 'pass');
    assert.equal(move.cards.length, 3);
    const res = hearts.applyMove(st, s, move, rng);
    assert.ok(res.ok);
    if (!res.ok) return;
    picked[s] = move.cards;
    assert.equal(!!res.reveal, s === 's3', 'only the fourth seat reveals');
    for (const ev of res.events.filter((e) => e.type === 'hearts.pass-pick')) assert.ok(!JSON.stringify(ev).match(/"[0-9JQKA]+[CDHS]"/), 'a pick does not name its cards');
    st = res.state;
  }
  assert.equal(view(st, 's0').phase, 'play');
  SEATS.forEach((s, i) => {
    const to = SEATS[(i + 1) % 4];
    for (const c of picked[s]) assert.ok(view(st, to).hand.includes(c), `${c} passed left from ${s}`);
    assert.equal(view(st, s).hand.length, 13);
  });
  const leader = st.leader;
  assert.ok(view(st, leader).hand.includes('2C'));
  assert.deepEqual(hearts.getLegalMoves(st, leader), [{ kind: 'play', card: '2C' }]);
  assert.match(refused(st, leader, view(st, leader).hand.find((c: string) => c !== '2C')), /two of clubs/);
});

test('pass: batch pass validates duplicates, wrong count, and unheld cards; bot submits all three in one move', () => {
  const st: any = hearts.setup({ seats: SEATS, rng });
  const hand = view(st, 's0').hand as string[];
  const other = (view(st, 's1').hand as string[])[0];
  assert.match((hearts.applyMove(st, 's0', { kind: 'pass', cards: [hand[0], hand[0], hand[1]] } as any, rng) as any).error, /three different/);
  assert.match((hearts.applyMove(st, 's0', { kind: 'pass', cards: [hand[0], hand[1]] } as any, rng) as any).error, /three cards/);
  assert.match((hearts.applyMove(st, 's0', { kind: 'pass', cards: [hand[0], hand[1], other] } as any, rng) as any).error, /do not hold/);
  const bot = hearts.computeBotMove(st, 's0', rng) as any;
  assert.equal(bot.kind, 'pass');
  assert.equal(bot.cards.length, 3);
  const res = hearts.applyMove(st, 's0', bot, rng);
  assert.ok(res.ok);
  if (!res.ok) return;
  assert.equal(view(res.state, 's1').picked.s0, 3);
  assert.deepEqual(view(res.state, 's1').myPicks, []);
  assert.deepEqual(view(res.state, 's0').myPicks, bot.cards);
  assert.ok(!hearts.activeSeats(res.state).includes('s0'));
});

test('pass: legacy single-card picks per seat remain compatible, and a fourth pick or repeat is refused', () => {
  let st: any = hearts.setup({ seats: SEATS, rng });
  const [c0, c1, c2, c3] = view(st, 's0').hand as string[];
  st = (hearts.applyMove(st, 's0', { kind: 'pass', card: c0 }, rng) as any).state;
  assert.equal(view(st, 's1').picked.s0, 1);
  assert.deepEqual(view(st, 's1').myPicks, []);
  assert.deepEqual(view(st, 's0').myPicks, [c0]);
  assert.ok(!hearts.getLegalMoves(st, 's0').some((m: any) => m.card === c0));
  assert.match((hearts.applyMove(st, 's0', { kind: 'pass', card: c0 }, rng) as any).error, /already picked/);
  st = (hearts.applyMove(st, 's0', { kind: 'pass', card: c1 }, rng) as any).state;
  st = (hearts.applyMove(st, 's0', { kind: 'pass', card: c2 }, rng) as any).state;
  assert.ok(!hearts.activeSeats(st).includes('s0'));
  assert.match((hearts.applyMove(st, 's0', { kind: 'pass', card: c3 }, rng) as any).error, /already picked your three/);
});

test('follow suit: a seat holding the led suit must play it', () => {
  const st = play({ s1: ['3D', '9D', 'AH', 'KS'] }, { trick: ['5D'], leader: 's0' });
  assert.equal(refused(st, 's1', 'AH'), 'You must follow suit: play a diamond.');
  assert.deepEqual(hearts.getLegalMoves(st, 's1').map((m: any) => m.card), ['3D', '9D']);
  assert.equal(refused(st, 's1', 'QS'), 'You do not hold the queen of spades.');
  assert.match(refused(st, 's2', '3D'), /not your turn/);
  ok(st, 's1', '9D');
  const void_ = play({ s1: ['AH', 'KS'] }, { trick: ['5D'] });
  assert.equal(hearts.getLegalMoves(void_, 's1').length, 2, 'a void seat may play anything');
});

test('the highest card of the led suit wins the trick and leads the next, and lastTrick records the trick', () => {
  const st = play({ s0: ['9C'], s1: ['2C'], s2: ['AD'], s3: ['KC'] }, { tricksDone: 4, leader: 's0' });
  assert.equal(view(st, null).lastTrick, null);
  let res = ok(st, 's0', '9C');
  res = ok(res.state, 's1', '2C');
  res = ok(res.state, 's2', 'AD');
  res = ok(res.state, 's3', 'KC');
  assert.equal(view(res.state, null).leader, 's3');
  assert.deepEqual(view(res.state, null).lastTrick, {
    cards: [
      { seat: 's0', card: '9C' },
      { seat: 's1', card: '2C' },
      { seat: 's2', card: 'AD' },
      { seat: 's3', card: 'KC' },
    ],
    winner: 's3',
    points: 0,
  });
  assert.ok(res.events.some((e) => e.type === 'hearts.trick-won' && e.seat === 's3'));

  // Penalty points are summed on lastTrick (Queen of spades = 13, Heart = 1).
  const pen = play({ s0: ['9C'], s1: ['QS'], s2: ['2H'], s3: ['4C'] }, { tricksDone: 5, leader: 's0' });
  let r2 = ok(pen, 's0', '9C');
  r2 = ok(r2.state, 's1', 'QS');
  r2 = ok(r2.state, 's2', '2H');
  r2 = ok(r2.state, 's3', '4C');
  assert.equal(view(r2.state, null).lastTrick.winner, 's0');
  assert.equal(view(r2.state, null).lastTrick.points, 14);
});

test('hearts cannot lead until broken, unless the hand is all hearts', () => {
  const st = play({ s0: ['QH', '4S', 'AS'], s1: ['2H', '3H'] }, { leader: 's0' });
  assert.equal(refused(st, 's0', 'QH'), 'Hearts have not been broken yet.');
  assert.deepEqual(hearts.getLegalMoves(st, 's0').map((m: any) => m.card), ['4S', 'AS']);
  const allHearts = play({ s0: ['QH', '3H'] }, { leader: 's0' });
  assert.equal(hearts.getLegalMoves(allHearts, 's0').length, 2);
  assert.equal(hearts.getLegalMoves(play({ s0: ['QH', '4S'] }, { broken: true }), 's0').length, 2);
  // A heart discarded on a trick breaks them; a spade lead does not.
  assert.equal(view(ok(play({ s0: ['4S'] }), 's0', '4S').state, null).broken, false);
  assert.equal(view(ok(play({ s1: ['2H', '4D'] }, { trick: ['5S'] }), 's1', '2H').state, null).broken, true);
});

test('first trick: no hearts or queen of spades unless forced', () => {
  const clubsLed = ['2C'];
  const st = play({ s1: ['3D', 'QS', 'AH'] }, { trick: clubsLed, leader: 's0', tricksDone: 0 });
  assert.match(refused(st, 's1', 'QS'), /first trick/);
  assert.match(refused(st, 's1', 'AH'), /first trick/);
  ok(st, 's1', '3D');
  const forced = play({ s1: ['QS', 'AH', '4H'] }, { trick: clubsLed, leader: 's0', tricksDone: 0 });
  assert.equal(hearts.getLegalMoves(forced, 's1').length, 3);
  const mustFollow = play({ s1: ['3C', 'QS'] }, { trick: clubsLed, leader: 's0', tricksDone: 0 });
  assert.equal(refused(mustFollow, 's1', 'QS'), 'You must follow suit: play a club.');
});

test('scoring: hearts are 1, the queen of spades 13', () => {
  const won = { s0: ['QS', '2H'], s1: ['3H', '4H', 'AC'], s2: ['2D'], s3: ['5H'] };
  const st = play({ s0: ['9C'], s1: ['2C'], s2: ['3C'], s3: ['4C'] }, { tricksDone: 12, won, scores: { s0: 5, s1: 6, s2: 7, s3: 8 }, leader: 's0' });
  let res = ok(st, 's0', '9C');
  for (const [s, c] of [['s1', '2C'], ['s2', '3C'], ['s3', '4C']]) res = ok(res.state, s, c);
  assert.deepEqual(view(res.state, null).scores, { s0: 19, s1: 8, s2: 7, s3: 9 });
  assert.equal(view(res.state, null).handNo, 2);
  assert.equal(view(res.state, null).lastTrick, null);
  assert.equal(view(res.state, 's0').phase, 'pass');
  assert.equal(view(res.state, null).passDir, 'across');
  assert.equal(res.reveal, true, 'a fresh deal reveals new hands');
});

test('shooting the moon gives 26 to every other seat', () => {
  const hearts13 = ['2H', '3H', '4H', '5H', '6H', '7H', '8H', '9H', '10H', 'JH', 'QH', 'KH', 'AH'];
  const st = play({ s0: ['AC'], s1: ['2C'], s2: ['3C'], s3: ['4C'] }, { tricksDone: 12, won: { s0: [...hearts13, 'QS'] }, scores: { s0: 10, s1: 20, s2: 30, s3: 40 }, leader: 's0' });
  let res = ok(st, 's0', 'AC');
  for (const [s, c] of [['s1', '2C'], ['s2', '3C'], ['s3', '4C']]) res = ok(res.state, s, c);
  assert.deepEqual(view(res.state, null).scores, { s0: 10, s1: 46, s2: 56, s3: 66 });
  assert.ok(res.events.some((e) => e.type === 'hearts.hand-scored' && e.moon === 's0'));
});

test('the game ends when a seat reaches 100 at the end of a hand; lowest score wins, ties share', () => {
  const finish = (scores: Record<string, number>, won: Record<string, string[]>) => {
    const st = play({ s0: ['9C'], s1: ['2C'], s2: ['3C'], s3: ['4C'] }, { tricksDone: 12, won, scores, leader: 's0' });
    let res = ok(st, 's0', '9C');
    for (const [s, c] of [['s1', '2C'], ['s2', '3C'], ['s3', '4C']]) res = ok(res.state, s, c);
    return res.state;
  };
  const done = finish({ s0: 90, s1: 40, s2: 40, s3: 50 }, { s0: ['QS'] });
  assert.deepEqual(hearts.outcome(done), { winners: ['s1', 's2'], scores: { s0: 103, s1: 40, s2: 40, s3: 50 } } as any);
  assert.deepEqual(hearts.activeSeats(done), []);
  assert.match((hearts.applyMove(done, 's0', { kind: 'play', card: '2C' }, rng) as any).error, /over/);
  const goesOn = finish({ s0: 80, s1: 40, s2: 40, s3: 50 }, { s0: ['QS'], s1: ['2H'] });
  assert.equal(hearts.outcome(goesOn), null);
});

test('every malformed move is refused with a reason and never throws', () => {
  const st = hearts.setup({ seats: SEATS, rng });
  for (const move of [null, undefined, 'play', 7, [], {}, { kind: 'jump' }, { kind: 'play' }, { kind: 'play', card: 5 }, { kind: 'pass', card: 'ZZ' }, { kind: 'play', card: '2C' }]) {
    const res = hearts.applyMove(st, 's0', move as any, rng);
    assert.ok(!res.ok);
    assert.ok(typeof (res as any).error === 'string' && (res as any).error.length > 8);
  }
});

test('bot matches: pass direction rotates per hand, projections hold no other hand, and the game ends', () => {
  const dirs: string[] = [];
  let st: any = hearts.setup({ seats: SEATS, rng: createRng('rotate') });
  for (let n = 0; n < 5000 && !hearts.outcome(st); n++) {
    for (const viewer of [...SEATS, null]) {
      const json = JSON.stringify(view(st, viewer));
      // The view carries no log, so every other seat's cards are checked in every hand, not only hand 1.
      for (const s of SEATS.filter((x) => x !== viewer))
        for (const card of st.zones[`hand:${s}`]) assert.ok(!json.includes(JSON.stringify(card)), `${card} from ${s} leaked to ${viewer}`);
    }
    if (dirs.length === st.handNo) dirs.push(view(st, null).passDir);
    const seat = hearts.activeSeats(st)[0];
    const move = hearts.computeBotMove(st, seat, rng);
    const res = hearts.applyMove(st, seat, move, rng);
    assert.ok(res.ok, !res.ok ? res.error : '');
    if (res.ok) st = res.state;
  }
  assert.ok(hearts.outcome(st), 'the match finished');
  assert.ok(dirs.length >= 4);
  dirs.forEach((d, i) => assert.equal(d, ['left', 'right', 'across', 'hold'][i % 4]));
  const winners = hearts.outcome(st)!.winners;
  const scores = hearts.outcome(st)!.scores!;
  for (const w of winners) assert.equal(scores[w], Math.min(...Object.values(scores)));
});

test('bot difficulty tiers produce legal deterministic moves across pass and play phases', () => {
  for (const tier of ['easy', 'normal', 'hard'] as const) {
    let st: any = hearts.setup({ seats: SEATS, rng: createRng(`hearts-tier:${tier}`) });
    for (let step = 0; step < 30 && !hearts.outcome(st); step++) {
      const seat = hearts.activeSeats(st)[0];
      const legal = hearts.getLegalMoves(st, seat).map((m) => JSON.stringify(m));
      const m1 = hearts.computeBotMove(st, seat, createRng(`move:${tier}:${step}`), tier);
      const m2 = hearts.computeBotMove(st, seat, createRng(`move:${tier}:${step}`), tier);
      assert.deepEqual(m1, m2, `hearts ${tier} deterministic at step ${step}`);
      assert.ok(legal.includes(JSON.stringify(m1)), `hearts ${tier} legal at step ${step}`);
      const res = hearts.applyMove(st, seat, m1, createRng(`apply:${tier}:${step}`));
      assert.ok(res.ok, !res.ok ? res.error : '');
      if (res.ok) st = res.state;
    }
  }
});

test('with passing off, every hand is kept as dealt and starts with the two of clubs', () => {
  let st: any = hearts.setup({ seats: SEATS, rng: createRng('no-pass'), options: { passing: false, moon: 'others' } });
  for (let hand = 0; hand < 2; hand++) {
    assert.equal(view(st, 's0').phase, 'play');
    assert.equal(view(st, 's0').passDir, 'hold');
    assert.deepEqual(hearts.getLegalMoves(st, st.leader), [{ kind: 'play', card: '2C' }]);
    while (st.handNo === hand) {
      const seat = hearts.activeSeats(st)[0];
      const res = hearts.applyMove(st, seat, hearts.computeBotMove(st, seat, rng, 'normal'), rng);
      assert.ok(res.ok);
      st = (res as any).state;
    }
  }
});

test('every seat and spectator can read how the table plays', () => {
  const st = hearts.setup({ seats: SEATS, rng, options: { passing: false, moon: 'shooter' } });
  for (const seat of ['s0', null]) assert.deepEqual(view(st, seat).house, { passing: false, moonDrops: true });
  assert.deepEqual(view(hearts.setup({ seats: SEATS, rng }), null).house, { passing: true, moonDrops: false });
});

test('shooting the moon can take 26 off the shooter instead, even below zero', () => {
  const won = { s0: ['QS', ...['2', '3', '4', '5', '6', '7', '8', '9', '10', 'J', 'Q', 'K'].map((r) => `${r}H`), '3C', '4C', '5C'] };
  const last = (moon: 'others' | 'shooter') => {
    const base: any = hearts.setup({ seats: SEATS, rng, options: { passing: true, moon } });
    const st = { ...play({ s0: ['AH'], s1: ['2D'], s2: ['3D'], s3: ['4D'] }, { tricksDone: 12, broken: true, won, scores: { s0: 10, s1: 20, s2: 30, s3: 90 } }), house: base.house };
    let at: any = st;
    let res: any;
    for (const [s, c] of [['s0', 'AH'], ['s1', '2D'], ['s2', '3D'], ['s3', '4D']]) at = (res = ok(at, s, c)).state;
    return { scores: at.scores, scored: res.events.find((e: any) => e.type === 'hearts.hand-scored'), over: at.phase === 'over' };
  };
  assert.deepEqual(last('others').scores, { s0: 10, s1: 46, s2: 56, s3: 116 });
  assert.equal(last('others').over, true);
  const { scores, scored, over } = last('shooter');
  assert.deepEqual(scores, { s0: -16, s1: 20, s2: 30, s3: 90 });
  assert.equal(over, false);
  assert.equal(describeEvent(scored, { s0: 'Maya', s1: 'Alex', s2: 'Bo', s3: 'Kit' }), 'Hand 2 scored (Maya shot the moon!) — Maya −26 (-16), Alex +0 (20), Bo +0 (30), Kit +0 (90)');
});
