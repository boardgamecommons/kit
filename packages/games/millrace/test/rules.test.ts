// Millrace's rules, one test for each paragraph of RULES.md, and the proof that every deal can be won.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { act, createRng, hostOf, startMatch, type Game } from '@boardgamecommons/core';
import game, { dealt, type Held, type Move, type State } from '../src/index.ts';
import { deal, search, spare, SPARES, TRIES } from '../src/deal.ts';
import { LEVELS, SCENARIOS } from '../src/scenarios.ts';
import { HAND, HEAP, ROUNDS, run, SHARE, sum, type Order } from '../src/valley.ts';

const rng = createRng('rules');
const seatsOf = (n: number) => Array.from({ length: n }, (_, i) => `s${i}`);
const start = (n = 4, valley = 1, level = 1, seed = 'start') => game.setup({ seats: seatsOf(n), rng: createRng(seed), options: { valley, level } });
function play(st: State, seat: string, move: Move): State {
  const res = game.applyMove(st, seat, move, rng);
  assert.ok(res.ok, res.ok ? '' : res.error);
  return res.state;
}
const refused = (st: State, seat: string, move: unknown): string => {
  const res = game.applyMove(st, seat, move as Move, rng);
  assert.ok(!res.ok);
  return res.error;
};
const lay = (card: number, use: 'open' | 'bag' = 'open'): Move => ({ kind: 'lay', card, use });
/** A table of four about to play a round in which each lays the one card given, as [pond it rains on, rain, gate, how far]. */
function rigged(cards: [number, number, string, number][], more: Partial<State> = {}, valley = 2): State {
  const st = start(4, valley);
  const hands = Object.fromEntries(cards.map(([on, rain, gate, open], i): [string, Held[]] => [`s${i}`, [{ n: i + 1, on, rain, face: `${gate}${open}.${i + 1}` }]]));
  return { ...st, hands, levels: SCENARIOS[valley - 1].banks.map(() => 0), orders: SCENARIOS[valley - 1].banks.map(() => [{ at: 2 }, { at: 2 }]), ...more };
}
const layAll = (st: State, bags: number[] = []) => st.seats.reduce((s, seat, i) => play(s, seat, lay(i + 1, bags.includes(i) ? 'bag' : 'open')), st);

test('every valley, level and number of players is dealt a table that can be won', () => {
  let proved = 0;
  for (let valley = 1; valley <= SCENARIOS.length; valley++)
    for (let level = 1; level <= LEVELS.length; level++)
      for (const n of [1, 2, 3, 4])
        for (let k = 0; k < 5; k++) {
          const seed = `prove-${k}`;
          const { state, line } = dealt(seatsOf(n), valley, level, createRng(seed));
          assert.deepEqual(state, start(n, valley, level, seed), 'the line is for the very deal the table gets');
          let st = state;
          for (const round of line) for (const [i, moves] of round.entries()) for (const m of moves) if (st.phase === 'lay') st = play(st, `s${i}`, m);
          assert.equal(st.phase, 'won', `valley ${valley}, level ${level}, ${n} players, ${seed}`);
          assert.equal(st.bags, state.bags, 'and not a drop is lost on the way');
          proved++;
        }
  console.log(`${proved} deals won by the line they were made round`);
});

test('a deal that runs out of tries takes a spare, and every spare comes out quickly in every valley', () => {
  for (const sc of SCENARIOS)
    for (const level of LEVELS)
      for (const n of [1, 2, 3, 4]) for (const k of SPARES) assert.ok(search(sc, level, n, spare(k), 800), `${sc.name}, ${n} players, spare ${k}`);
  // One Shaft now and then needs more than the limit. That table still opens, with a line that wins.
  const [valley, level, seed] = [7, 3, 'slow-4'];
  assert.equal(search(SCENARIOS[valley - 1], LEVELS[level - 1], 1, createRng(seed), TRIES), null, 'this one runs out');
  const { state, line } = dealt(['s0'], valley, level, createRng(seed));
  let st = state;
  for (const [moves] of line) for (const m of moves) if (st.phase === 'lay') st = play(st, 's0', m);
  assert.equal(st.phase, 'won');
});

test('where a card lies in a hand says nothing about the winning line', () => {
  for (const n of [1, 2, 3, 4]) {
    const [size, share, deals] = [HAND[n], SHARE[n], 4000];
    // How often the card in each place is one the line lays that round: in the opening hand, in the middle, and just before the piles run out.
    for (const round of [1, 2, 5, ROUNDS - Math.ceil((size - 1) / share)]) {
      const hits = Array(size).fill(0);
      for (let k = 0; k < deals; k++) {
        const { piles, line } = deal(SCENARIOS[0], LEVELS[0], n, createRng(`place-${k}`));
        const gone = new Set(line.slice(0, round - 1).flatMap((r) => r[0]));
        const hand = piles[0].slice(0, size + (round - 1) * share).filter((c) => !gone.has(c));
        assert.equal(hand.length, size);
        hand.forEach((c, i) => (hits[i] += Number(line[round - 1][0].includes(c))));
      }
      const even = share / size;
      const room = 4.5 * Math.sqrt((even * (1 - even)) / deals);
      hits.forEach((h, i) => assert.ok(Math.abs(h / deals - even) < room, `${n} players, round ${round}, place ${i + 1}: ${(h / deals).toFixed(3)}, not ${even.toFixed(3)}`));
    }
  }
});

test('hands, shares and the wind are right for each number of players', () => {
  for (const n of [1, 2, 3, 4]) {
    const st = start(n);
    for (const s of st.seats) assert.equal(st.hands[s].length, HAND[n]);
    assert.equal(st.wind.length, n % 2 ? ROUNDS : 0);
    assert.equal(SHARE[n] * n + (n % 2), 4, 'four cards fall every round');
    const all = [...Object.values(st.hands).flat(), ...Object.values(st.piles).flat(), ...st.wind];
    assert.equal(all.length, ROUNDS * 4);
    assert.equal(new Set(all.map((c) => c.face)).size, all.length);
    assert.equal(st.lanterns, n === 1 ? 0 : 4);
  }
  assert.throws(() => start(5), /1 to 4/);
});

test('a higher level asks for more with less', () => {
  for (let i = 1; i < LEVELS.length; i++) {
    const [a, b] = [LEVELS[i - 1], LEVELS[i]];
    assert.ok(b.orders >= a.orders && b.bags <= a.bags && b.lanterns <= a.lanterns && b.slack <= a.slack);
    assert.notDeepEqual(a, b);
  }
});

test('hands shrink once a pile has run out, and nobody is ever short of a card to lay', () => {
  for (const [n, size] of [[1, 3], [2, 2], [3, 1], [4, 1]]) {
    const { state, line } = dealt(seatsOf(n), 1, 1, createRng('short'));
    // Orders that are never filled, and more rounds than orders, so that the game runs to its last round.
    let st: State = { ...state, orders: [[{ at: 99 }], [], []], bags: HEAP };
    for (const round of line.slice(0, ROUNDS - 1)) for (const [i, moves] of round.entries()) for (const m of moves) st = play(st, `s${i}`, m);
    assert.equal(st.round, ROUNDS);
    assert.ok(st.seats.every((s) => st.hands[s].length === size && size >= SHARE[n]));
  }
});

test('one card each for four, two each for two, and nobody lays twice', () => {
  let st = start(4);
  const card = st.hands.s0[0].n;
  assert.match(refused(st, 's0', lay(st.hands.s1[0].n)), /not in your hand/);
  assert.match(refused(st, 's0', { kind: 'lay', card, use: 'keep' }), /Open its gate/);
  assert.match(refused(st, 'x', lay(card)), /not seated/);
  assert.match(refused(st, 's0', { kind: 'pass' }), /Lay a card/);
  st = play(st, 's0', lay(card));
  assert.match(refused(st, 's0', lay(st.hands.s0[0].n)), /have laid/);
  assert.deepEqual(game.activeSeats(st), ['s1', 's2', 's3']);
  let two = start(2);
  two = play(two, 's0', lay(two.hands.s0[0].n));
  assert.deepEqual(game.activeSeats(two), ['s0', 's1']);
  for (const s of ['s0', 's1', 's1']) two = play(two, s, lay(two.hands[s][0].n));
  assert.equal(two.round, 2);
  assert.ok(two.seats.every((s) => two.hands[s].length === 5), 'everyone draws back up');
});

test('rain falls first, then gates open from the top, and the water runs on through the next', () => {
  const st = layAll(rigged([[0, 3, 'A', 5], [1, 0, 'B', 2], [1, 0, 'D', 4], [3, 1, 'C', 3]]));
  assert.deepEqual(st.last!.flows, [3, 2, 2, 3]);
  assert.deepEqual(st.levels, [0, 1, 0, 0]);
  assert.deepEqual(st.last!.filled, [0, 1, 2, 3]);
  assert.deepEqual(st.done, [1, 1, 1, 1], 'one order a mill a round');
  // Two cards for one gate add up.
  assert.equal(layAll(rigged([[0, 3, 'A', 2], [0, 2, 'A', 2], [1, 0, 'D', 2], [1, 0, 'D', 2]])).last!.flows[0], 4);
});

test('a flood in the round that would fill the last order still loses', () => {
  const cards: [number, number, string, number][] = [[0, 3, 'A', 2], [1, 3, 'A', 2], [1, 3, 'A', 2], [2, 0, 'A', 2]];
  const last = { bags: 0, orders: [[{ at: 3 }], [], [], []] };
  const st = layAll(rigged(cards, last));
  assert.deepEqual([st.last!.filled, st.phase, st.end], [[0], 'lost', 'flood']);
  assert.equal(layAll(rigged(cards, { ...last, bags: 4 })).phase, 'won');
});

test('a drop over a bank costs a sandbag, one card can fill one, and there is room for six', () => {
  const flood: [number, number, string, number][] = [[0, 3, 'B', 2], [0, 3, 'C', 2], [1, 0, 'C', 2], [1, 0, 'D', 2]];
  let st = layAll(rigged(flood, { bags: 2 }));
  assert.deepEqual([st.last!.spills[0], st.last!.used, st.bags, st.levels[0]], [1, 1, 1, 5]);
  st = layAll(rigged(flood, { bags: 0 }), [2]);
  assert.deepEqual([st.phase, st.bags, st.last!.added], ['lay', 0, 1], 'a sandbag filled this round stops a drop this round');
  assert.equal(st.last!.flows[2], 0, 'its gate stays shut');
  assert.equal(layAll(rigged([[0, 0, 'A', 2], [0, 0, 'A', 2], [0, 0, 'A', 2], [0, 0, 'A', 2]], { bags: 5 }), [0, 1, 2]).bags, HEAP);
  st = layAll(rigged(flood, { bags: 0 }));
  assert.deepEqual([st.phase, st.end], ['lost', 'flood']);
  assert.deepEqual(game.outcome(st), { winners: [], together: { won: false, level: 1, levels: 5 } });
  assert.deepEqual(game.activeSeats(st), []);
  assert.match(refused(st, 's0', lay(1)), /over/);
});

test('the table wins on its last order, and loses as soon as too few rounds are left', () => {
  const dry: [number, number, string, number][] = [[0, 3, 'A', 3], [1, 0, 'B', 2], [1, 0, 'B', 2], [1, 0, 'B', 2]];
  const one = (o: Order[]) => ({ orders: [o, [], [], []] });
  const won = layAll(rigged(dry, one([{ at: 3 }])));
  assert.deepEqual(game.outcome(won), { winners: won.seats, together: { won: true, level: 1, levels: 5 } });
  const late = { ...one([{ at: 2 }, { at: 2 }, { at: 2 }]), round: ROUNDS - 1 };
  assert.deepEqual([layAll(rigged(dry, late)).phase, layAll(rigged(dry, late)).end], ['lost', 'time']);
  assert.equal(layAll(rigged(dry, { ...late, round: ROUNDS - 2 })).phase, 'lay');
});

test('each valley’s twist does what the rules say', () => {
  const go = (valley: number, levels: number[], open: number[], next: Order[] = []) => run(SCENARIOS[valley - 1], levels, levels.map(() => 0), open, next);
  assert.equal(go(3, [0, 4, 0, 0], [0, 0, 0, 0]).spills[1], 1, 'Birch holds 3');
  assert.deepEqual(go(4, [0, 0, 0, 5], [0, 0, 0, 5]).spills, [0, 0, 0, 0, 0]);
  assert.equal(go(4, [0, 0, 2, 5], [0, 0, 2, 7]).spills.at(-1), 2, 'the village takes 5');
  assert.deepEqual(go(5, [3, 3, 0, 0], [3, 2, 0, 0], [{ at: 2, exact: true }, { at: 2, exact: true }]).filled, [1], 'exactly 2');
  assert.deepEqual(go(6, [2, 2, 2, 2], [0, 0, 0, 0]).levels, [2, 2, 1, 2]);
  const pair = [{ at: 2 }, { at: 2 }, { at: 2 }, { at: 2 }];
  assert.deepEqual(go(7, [0, 3, 0, 0], [0, 2, 0, 0], pair).filled, []);
  assert.deepEqual(go(7, [0, 3, 0, 3], [0, 2, 0, 2], pair).filled, [1, 3]);
  assert.deepEqual(run(SCENARIOS[6], [0, 3, 0, 0], [0, 0, 0, 0], [0, 2, 0, 0], [{ at: 2 }, { at: 2 }, { at: 2 }, undefined]).filled, [1], 'alone once Damson is done');
  assert.equal(start(4, 8).lanterns, 0);
  assert.equal(go(9, [0, 0, 5, 0], [0, 0, 5, 0]).flows[2], 3);
  assert.equal(SCENARIOS[9].banks.length, 5);
});

test('a lantern shows one card to everyone until it is laid, and the lanterns run out', () => {
  let st = start(4);
  const card = st.hands.s0[1];
  assert.equal(game.projectView(st, 's2').hands.s0[1].face, null);
  st = play(st, 's0', { kind: 'show', card: card.n });
  assert.equal(st.lanterns, 3);
  for (const s of ['s1', 's2', null]) assert.equal(game.projectView(st, s).hands.s0[1].face, card.face);
  assert.match(refused(st, 's0', { kind: 'show', card: card.n }), /already/);
  st = play(st, 's0', lay(card.n));
  assert.equal(game.projectView(st, 's1').laid[0].face, card.face);
  assert.equal(game.projectView(st, 's1').laid[0].bag, null, 'but not what it is for');
  assert.match(refused({ ...st, lanterns: 0 }, 's1', { kind: 'show', card: st.hands.s1[0].n }), /no lanterns/);
  assert.ok(!game.getLegalMoves({ ...st, lanterns: 0 }, 's1').some((m) => m.kind === 'show'));
});

test('nothing laid or shown can be taken back, because it has told the others something', async () => {
  const host = hostOf(game as unknown as Game);
  const rec = await startMatch(host, { version: 'test', seats: seatsOf(4), bots: [], seed: 'undo' });
  const { n } = (rec.state as unknown as State).hands.s0[0];
  for (const move of [lay(n), { kind: 'show', card: n } as Move]) {
    const res = await act(host, rec, 's0', { kind: 'move', move });
    assert.ok(res.ok);
    assert.equal((await act(host, res.rec, 's0', { kind: 'undo' })).ok, false);
  }
});

test('what a player can’t see changes nothing they can: the view, the moves, whose turn it is and what they are told', () => {
  for (const n of [1, 2, 3, 4])
    for (const valley of [2, 8]) {
      let st = start(n, valley, 2, `swap-${n}`);
      const pick = createRng(`swap-${n}`);
      for (let k = 0; !game.outcome(st); k++) {
        const seat = pick.shuffle(game.activeSeats(st))[0];
        const legal = game.getLegalMoves(st, seat);
        const move = legal[pick.int(legal.length)];
        for (const viewer of [...st.seats, null]) {
          // Every face this player can't read becomes another, and so does what each card laid is for.
          const other = (c: Held): Held => ({ ...c, face: `${'EDCBA'['ABCDE'.indexOf(c.face![0])]}${7 - Number(c.face![1])}.${c.n}` });
          const swap = (s: string, c: Held) => (s === viewer || c.shown ? c : other(c));
          const hidden: State = {
            ...st,
            hands: Object.fromEntries(st.seats.map((s) => [s, st.hands[s].map((c) => swap(s, c))])),
            piles: Object.fromEntries(st.seats.map((s) => [s, st.piles[s].map((c) => ({ ...other(c), on: 0, rain: 3 }))])),
            wind: st.wind.map((c, i) => (i ? { ...other(c), on: 0, rain: 3 } : other(c))),
            laid: st.laid.map((c) => (c.seat === viewer ? c : { ...c, ...swap(c.seat, c), bag: !c.bag })),
          };
          const told = (s: State) => [game.projectView(s, viewer), viewer === null ? [] : game.getLegalMoves(s, viewer), game.activeSeats(s), game.phaseKey!(s), game.outcome(s)];
          assert.deepEqual(told(hidden), told(st), `${viewer ?? 'a spectator'}, step ${k}`);
          // The last card of a round turns every card over, so only the ones before it must tell nothing.
          if (move.kind === 'show' || seat === viewer || sum(st.seats.map((s) => SHARE[n] - st.laid.filter((c) => c.seat === s).length)) === 1) continue;
          const events = (s: State, m: Move) => { const r = game.applyMove(s, seat, m, createRng('same')); assert.ok(r.ok); return r.events; };
          assert.deepEqual(events(hidden, { ...move, use: move.use === 'bag' ? 'open' : 'bag' }), events(st, move));
        }
        st = play(st, seat, move);
      }
    }
});
