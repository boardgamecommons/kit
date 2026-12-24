// The Dominoes table: what it tells each player, what others may see touched, and that every tile can be hit with a finger.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { join } from 'node:path';
import { act, createRng, frameFor, hostOf, startMatch, type Frame, type Game, type Json, type MatchRecord, type OptionValues } from '@boardgamecommons/core';
import { dominoes } from '@boardgamecommons/tabletop';
import { finished } from '../../../core/test/finished.ts';
import { touched } from '../../../presentation/test/touched.ts';
import { loadUi } from '../../hex/test/load-model.ts';
import game, { type Move, type State } from '../src/index.ts';
import { redealt } from './hidden.ts';

const [{ model }, { touch }] = await Promise.all(['model', 'touch'].map((f) => loadUi(join(import.meta.dirname, `../ui/${f}.ts`))));
const seatsOf = (n: number) => Array.from({ length: n }, (_, i) => `s${i}`);
const host = hostOf(game as unknown as Game);
const start = (seed: string, n: number, options?: OptionValues) => startMatch(host, { version: 'test', seats: seatsOf(n), bots: [], seed, options });
const scene = (frame: unknown, narrow: boolean, pending: unknown = null, local: string | null = null) => model({ t: 'frame', frame, pending }, narrow, local);
const TABLES: [number, OptionValues][] = [[2, {}], [3, { rules: 'block', nine: true }], [4, { rules: 'fives', pairs: true }], [4, { nine: true, pairs: true }], [4, {}]];

/** Plays at random, and shows each table on the way to `look`. */
async function walk(seed: string, n: number, options: OptionValues, moves: number, look: (rec: MatchRecord, st: State) => void | Promise<void>) {
  const rng = createRng(seed);
  let rec = await start(seed, n, options);
  for (let i = 0; i <= moves; i++) {
    const st = rec.state as unknown as State;
    await look(rec, st);
    if (game.outcome(st)) return;
    const [seat] = game.activeSeats(st);
    const legal = game.getLegalMoves(st, seat);
    const res = await act(host, rec, seat, { kind: 'move', move: legal[rng.int(legal.length)] as unknown as Json });
    assert.ok(res.ok);
    rec = res.rec;
  }
}

test('swapping every hidden tile changes nothing a player is sent, may do, is refused or sees, spectators included', async () => {
  const seen = { swapped: 0, moves: 0, ended: 0, refused: 0, count: 0, turnedUp: 0, wonMidHand: 0, must: 0 };
  const tables: [string, number, OptionValues, number][] = TABLES.map(([n, o], i) => [`hide-${i}`, n, o, 70]);
  for (let i = 0; i < 4; i++) tables.push([`hide-end-${i}`, 2, { rules: 'fives', target: 50 }, 400]);
  for (const [seed, n, options, moves] of tables)
    await walk(seed, n, options, moves, async (rec, st) => {
      // What everyone has been told since the deal. It says by itself whether the hands were turned up.
      const told = rec.log.slice(rec.log.findLastIndex((e) => e.events.some((v) => v.type === 'dominoes.deal')) + 1);
      const up = told.some((e) => e.events.some((v) => v.type === 'dominoes.hand-over'));
      if (st.phase === 'count') seen.count++;
      if (st.phase === 'over') seen[up ? 'turnedUp' : 'wonMidHand']++;
      const all = dominoes.set(st.house.set);
      const tries = [...all.flatMap((tile) => [{ kind: 'lead', tile }, { kind: 'play', tile, end: 'left' }, { kind: 'play', tile, end: 'right' }]), { kind: 'draw' }, { kind: 'pass' }, { kind: 'next' }] as Move[];
      for (const viewer of [...st.seats, null]) {
        const other = redealt(st, viewer, `${rec.seq}:${viewer}`, up);
        if (JSON.stringify([other.hands, other.yard]) !== JSON.stringify([st.hands, st.yard])) seen.swapped++;
        if (other.must !== st.must) seen.must++;
        const hidden = [...(up ? [] : st.seats.filter((s) => s !== viewer).flatMap((s) => st.hands[s])), ...st.yard];
        const [a, b] = await Promise.all([st, other].map((state) => frameFor(host, { ...rec, state } as unknown as MatchRecord, viewer)));
        assert.equal(a.log.length, rec.log.length);
        const words = JSON.stringify(a.log.slice(a.log.length - told.length));
        for (const t of hidden) assert.ok(!words.includes(`"${t}"`), `${viewer}: the log names ${t}`);
        assert.deepEqual(b, a, `${viewer}: the frame`);
        for (const narrow of [false, true]) {
          const [s, t] = [scene(a, narrow), scene(b, narrow)];
          assert.deepEqual(t, s, `${viewer}: the table`);
          assert.deepEqual(touch(t, b), touch(s, a), `${viewer}: what may be touched`);
        }
        for (const move of viewer ? tries : []) {
          const [x, y] = [st, other].map((s) => game.applyMove(s, viewer!, move, createRng('same')));
          if (!x.ok || !y.ok) {
            assert.deepEqual(y, x, `${viewer}: ${JSON.stringify(move)} refused`);
            seen.refused++;
            continue;
          }
          // Whether a move can be taken back must not turn on hidden tiles, or trying it and taking it back would tell of them.
          assert.equal(y.reveal, x.reveal, `${viewer}: ${JSON.stringify(move)} taken back`);
          // The tiles turned up at the end differ, of course. All that is said before that is the same.
          const before = (r: typeof x) => r.events.slice(0, r.events.findIndex((e) => e.type === 'dominoes.hand-over') >>> 0);
          assert.deepEqual(before(y), before(x));
          seen[x.state.phase === st.phase && y.state.phase === st.phase ? 'moves' : 'ended']++;
        }
      }
    });
  assert.ok(seen.swapped > 700 && seen.moves > 400 && seen.refused > 10_000, JSON.stringify(seen));
  for (const k of ['ended', 'count', 'turnedUp', 'wonMidHand', 'must'] as const) assert.ok(seen[k] > 0, `${k} never came up: ${JSON.stringify(seen)}`);
});

test('no tile in a hand, no draw and no place it could go is ever shared by touching it, and partners share no part of the line', async () => {
  const secret = (i: any) => /^(hand:|end:|drawn$|yard$|pass$)/.test(i.id);
  const alone = await touched({ game, players: 3, seed: 'touch-1', model, touch, secret, moves: 70 });
  assert.deepEqual(alone.told.slice(0, 5), []);
  assert.ok(alone.looked > 500, `only ${alone.looked} things pressed`);
  assert.ok(alone.shared.has('line') && alone.shared.has('seat'), [...alone.shared].join());
  assert.deepEqual([...alone.unread], [], 'a room passes on every name');
  const pairs = { ...game, setup: (o: object) => game.setup({ ...o, options: { pairs: true } } as never) };
  const two = await touched({ game: pairs, players: 4, seed: 'touch-2', model, touch, secret: (i: any) => secret(i) || i.id.startsWith('line:'), moves: 70 });
  assert.deepEqual(two.told.slice(0, 5), []);
  assert.deepEqual([[...two.shared], [...two.unread]], [['seat'], []]);
});

test('every tile you may play and every end is at least 44 px on a phone, upright and sideways, with any hand', async () => {
  let ends = 0;
  for (const [n, options] of TABLES)
    await walk(`size-${n}`, n, options, 60, async (rec, st) => {
      if (st.phase !== 'play') return;
      const frame = await frameFor(host, rec, st.turn);
      for (const [narrow, px] of [[true, 390], [false, 0.49 * 1200]] as const) {
        const plays = frame.legalMoves as Move[];
        for (const pending of [null, plays[0]]) {
          const s = scene(frame, narrow, pending);
          const scale = Math.max(px, s.minWidth ?? 0) / s.width;
          const targets = s.items.filter((i: any) => i.moveIndex !== undefined && !i.unseen);
          assert.ok(targets.length);
          for (const t of targets) assert.ok(t.w * scale >= 44 && t.h * scale >= 44, `${t.id}, ${st.hands[st.turn].length} held: ${t.w * scale} by ${t.h * scale}`);
          ends += targets.filter((t: any) => t.kind === 'end').length;
        }
      }
      const watching = scene(await frameFor(host, rec, null), true);
      assert.ok(watching.items.every((i: any) => i.move === undefined), 'a spectator can press nothing');
    });
  assert.ok(ends > 20, `only ${ends} ends seen`);
});

test('nothing lies over anything else, however long the line and the hands', async () => {
  const crosses = (a: any, b: any) => a.x + 1 < b.x + b.w && b.x + 1 < a.x + a.w && a.y + 1 < b.y + b.h && b.y + 1 < a.y + a.h;
  for (const [n, options] of TABLES)
    await walk(`fit-${n}`, n, options, 150, async (rec, st) => {
      for (const viewer of [st.turn, null])
        for (const narrow of [true, false]) {
          const s = scene(await frameFor(host, rec, viewer), narrow);
          const solid = s.items.filter((i: any) => !i.unseen);
          for (const [k, a] of solid.entries()) {
            assert.ok(a.x >= 0 && a.y >= 0 && a.x + a.w <= s.width + 0.01 && a.y + a.h <= s.height + 0.01, `${a.id} leaves the table`);
            for (const b of solid.slice(0, k)) assert.ok(!crosses(a, b), `${st.phase}, ${n} players, ${narrow}, holding ${st.hands[st.turn].length}: ${a.id} and ${b.id}`);
          }
          const ids = [...s.items.map((i: any) => i.id)];
          assert.equal(new Set(ids).size, ids.length);
          assert.equal(new Set(s.labels.map((l: any) => l.id)).size, s.labels.length);
        }
    });
});

const table = (over: Partial<State>, options: OptionValues = {}): State => ({ ...game.setup({ seats: ['s0', 's1'], rng: createRng('table'), options }), must: null, leader: 's0', turn: 's0', yard: ['6-6', '5-5', '0-0'], ...over });
const lineOf = (...tiles: string[]) => tiles.slice(1).reduce((l, t) => dominoes.join(l, t, 'right')!, dominoes.lead(tiles[0]));
const frameOf = async (st: State, seat = 's0'): Promise<Frame> => frameFor(host, { ...(await start('table', 2)), state: st } as unknown as MatchRecord, seat);

test('a tile that fits one end plays there, and one that fits both asks which', async () => {
  const frame = await frameOf(table({ line: lineOf('6-3', '3-4'), hands: { s0: ['6-4', '6-1', '2-0'], s1: ['1-0'] } }));
  const by = (s: any) => Object.fromEntries(s.items.map((i: any) => [i.id, i]));
  const s = by(scene(frame, true));
  assert.deepEqual(s['hand:6-1'].move, { kind: 'play', tile: '6-1', end: 'left' });
  assert.ok(s['hand:6-1'].onto.length === 1 && s[s['hand:6-1'].onto[0]].rest, 'it may be let go anywhere on the table, and lies by the end');
  assert.deepEqual(s['hand:6-4'].onto, ['end:left', 'end:right']);
  assert.deepEqual(s['hand:2-0'].onto, ['refuse'], 'and one that fits nowhere is let go to hear why');
  assert.ok(s['hand:2-0'].shade && s['hand:2-0'].moveIndex === undefined);
  assert.equal(scene(frame, true).status, 'Your turn: match the 6 or the 4.');
  const chosen = by(scene(frame, true, null, s['hand:6-4'].select));
  assert.deepEqual([chosen['end:left'].move.end, chosen['end:right'].move.end], ['left', 'right']);
  assert.equal(chosen['end:left'].label, '6 4 at the left end, by the 6 3');
});

test('Fives shows the total of the ends and what a tile would make', async () => {
  const frame = await frameOf(table({ line: lineOf('6-3', '3-4'), hands: { s0: ['6-1', '4-4'], s1: ['1-0'] } }, { rules: 'fives' }));
  const s = scene(frame, false);
  assert.equal(s.labels.find((l: any) => l.id === 'total').text, 'Ends 10');
  const item = (id: string) => s.items.find((i: any) => i.id === id);
  assert.equal(item('hand:6-1').label, '6 1, play for 5');
  assert.equal(item('hand:6-1').preview.value, '+5');
  assert.equal(item('hand:4-4').label, 'double 4, play', '6 and 8 make nothing');
});

test('a player who can’t go is told to draw or to pass, and the only way on can be pressed', async () => {
  const stuck = { line: lineOf('6-3', '3-4'), hands: { s0: ['2-0'], s1: ['4-0'] } };
  const draw = scene(await frameOf(table(stuck)), true);
  assert.equal(draw.status, 'Your turn: nothing fits, so draw.');
  assert.deepEqual(draw.items.filter((i: any) => i.moveIndex !== undefined).map((i: any) => i.id), ['yard']);
  const pass = scene(await frameOf(table({ ...stuck, yard: ['6-6', '5-5'] })), true);
  assert.equal(pass.status, 'Your turn: nothing fits, so pass.');
  assert.deepEqual(pass.items.filter((i: any) => i.moveIndex !== undefined).map((i: any) => i.id), ['pass']);
});

test('after a hand everyone’s tiles are on the table with their pips, and the final board names the winner', async () => {
  const st = table({ line: lineOf('6-3', '3-4'), hands: { s0: ['6-1'], s1: ['2-0', '5-1'] } });
  const res = game.applyMove(st, 's0', { kind: 'play', tile: '6-1', end: 'left' }, createRng('x'));
  assert.ok(res.ok);
  const s = scene(await frameOf(res.state), true);
  assert.equal(s.status, 'You went out: +8. Tap Deal.');
  assert.deepEqual(s.items.filter((i: any) => i.id.startsWith('shown:')).map((i: any) => i.id), ['shown:2-0', 'shown:5-1']);
  assert.equal(s.labels.find((l: any) => l.id === 'pips:s1').text, '8 pips');
  const { frame } = await finished(game, 3, 'end-1');
  for (const narrow of [false, true]) assert.match(scene(frame, narrow).status, /^Game over: .+ won\.$/);
});
