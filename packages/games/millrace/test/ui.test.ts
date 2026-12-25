// The Millrace table: where everything lies at every size, what each player may press, what is shared, how a round is shown and the story.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { join } from 'node:path';
import { act, botMove, frameFor, hostOf, startMatch, type Frame, type Game, type GameEvent, type GameStory, type MatchRecord } from '@boardgamecommons/core';
import { finished } from '../../../core/test/finished.ts';
import { touched } from '../../../presentation/test/touched.ts';
import { loadUi } from '../../hex/test/load-model.ts';
import game, { type Move, type State } from '../src/index.ts';

const [{ model, steps }, { touch }, { describeEvent }, { story }] = await Promise.all(['model', 'touch', 'events', 'story'].map((f) => loadUi(join(import.meta.dirname, `../ui/${f}.ts`))));
const host = hostOf(game as unknown as Game);
const table = (n: number, valley = 1, seed = 'ui') => startMatch(host, { version: 'test', seats: Array.from({ length: n }, (_, i) => `s${i}`), bots: [], seed, options: { valley, level: 2 } });
const move = async (rec: MatchRecord, seat: string, m: Move): Promise<MatchRecord> => {
  const res = await act(host, rec, seat, { kind: 'move', move: m });
  assert.ok(res.ok, res.ok ? '' : res.error);
  return res.rec;
};
const stateOf = (rec: MatchRecord) => rec.state as unknown as State;
/** Bots play until `turns` cards have been laid in a round after the first. */
async function middle(n: number, valley: number) {
  let rec = await table(n, valley);
  while (stateOf(rec).round < 3 || !stateOf(rec).laid.length) {
    const seat = game.activeSeats(stateOf(rec)).at(-1)!;
    rec = await move(rec, seat, (await botMove(host, rec, seat)) as unknown as Move);
    if (n === 1 && stateOf(rec).round === 3) break;
  }
  return rec;
}
const apart = (a: any, b: any) => a.x + a.w <= b.x + 0.01 || b.x + b.w <= a.x + 0.01 || a.y + a.h <= b.y + 0.01 || b.y + b.h <= a.y + 0.01;

for (const narrow of [false, true])
  test(`every valley and number of players fits ${narrow ? 'a phone, with targets of 44 px' : 'a wide screen'}`, async () => {
    for (const n of [1, 2, 3, 4])
      for (const valley of [1, 4, 7, 9, 10]) {
        const rec = await middle(n, valley);
        for (const seat of ['s0', null]) {
          const frame = await frameFor(host, rec, seat);
          const first = model({ t: 'frame', frame, pending: null }, narrow, null);
          const card = first.items.find((i: any) => i.select !== undefined);
          assert.equal(Boolean(card), seat === 's0');
          for (const scene of [first, model({ t: 'frame', frame, pending: null }, narrow, card?.select ?? null)]) {
            const where = `${n} players, valley ${valley}, ${seat}`;
            for (const i of scene.items) assert.ok(i.x >= -0.01 && i.y >= -0.01 && i.x + i.w <= scene.width + 0.01 && i.y + i.h <= scene.height + 0.01, `${where}: ${i.id} is on the table`);
            for (const l of scene.labels) assert.ok(l.x >= 0 && l.x <= scene.width && l.y >= 0 && l.y <= scene.height, `${where}: ${l.id}`);
            const press = scene.items.filter((i: any) => i.moveIndex !== undefined || i.select !== undefined);
            if (narrow) for (const i of press) assert.ok((Math.min(i.w, i.h) * 390) / scene.width >= 44, `${where}: ${i.id} is ${Math.min(i.w, i.h)}`);
            const solid = scene.items.filter((i: any) => ['mill', 'bags', 'lanterns', 'seat'].includes(i.kind) || (i.kind === 'card' && !i.small));
            for (const a of solid) for (const b of solid) assert.ok(a === b || apart(a, b), `${where}: ${a.id} is clear of ${b.id}`);
          }
        }
      }
  });

test('a chosen card can open its own gate, fill a sandbag or go under a lantern, and nothing else', async () => {
  const rec = await table(4, 2);
  const frame = await frameFor(host, rec, 's0');
  const first = model({ t: 'frame', frame, pending: null }, false, null);
  assert.equal(first.status, 'Your turn: lay a card.');
  assert.equal(first.items.filter((i: any) => i.moveIndex !== undefined && i.kind !== 'card').length, 0);
  const c = stateOf(rec).hands.s0[0];
  const picked = model({ t: 'frame', frame, pending: null }, false, first.items.find((i: any) => i.id === `card:${c.n}`).select);
  const gate = 'ABCDE'.indexOf(c.face![0]);
  assert.deepEqual(picked.items.filter((i: any) => i.move && i.kind !== 'card').map((i: any) => [i.id, i.move]).sort(), [
    ['bags', { kind: 'lay', card: c.n, use: 'bag' }], ['lanterns', { kind: 'show', card: c.n }], [`mill:${gate}`, { kind: 'lay', card: c.n, use: 'open' }],
  ]);
  const say = (m: Move) => model({ t: 'frame', frame, pending: m }, false, null).confirmLabel;
  assert.match(say({ kind: 'lay', card: c.n, use: 'open' }), /^Open \w+ by \d$/);
  assert.equal(say({ kind: 'lay', card: c.n, use: 'bag' }), 'Fill a sandbag');
  assert.equal(say({ kind: 'show', card: c.n }), 'Show this card');
});

test('nobody’s table holds the face of a card they can’t read', async () => {
  for (const n of [2, 3, 4]) {
    const rec = await middle(n, 2);
    const st = stateOf(rec);
    for (const seat of [...rec.seats, null]) {
      const { items } = model({ t: 'frame', frame: await frameFor(host, rec, seat), pending: null }, false, null);
      for (const s of st.seats) for (const c of [...st.hands[s], ...st.laid.filter((l) => l.seat === s)]) {
        const item = items.find((i: any) => i.id === `card:${c.n}`);
        assert.equal(item.front !== null, s === seat || Boolean(c.shown), `${seat} and ${s}’s card`);
      }
    }
  }
});

test('the cards turn over before the water moves', async () => {
  let rec = await table(4, 2);
  for (const s of ['s0', 's1', 's2']) rec = await move(rec, s, { kind: 'lay', card: stateOf(rec).hands[s][0].n, use: 'open' });
  const msg = async (r: MatchRecord) => ({ t: 'frame', frame: await frameFor(host, r, 's0'), pending: null });
  const before = await msg(rec);
  rec = await move(rec, 's3', { kind: 'lay', card: stateOf(rec).hands.s3[0].n, use: 'open' });
  const after = await msg(rec);
  assert.deepEqual(steps(after, before).map((s: any) => s.name), ['cards']);
  assert.deepEqual(steps(before, before), []);
  const showing = model(after, false, null, { step: 'cards', from: before });
  const water = (scene: any) => scene.items.filter((i: any) => i.kind === 'water').length;
  assert.equal(water(showing), water(model(before, false, null)), 'the ponds are as they were');
  assert.equal(showing.items.filter((i: any) => i.kind === 'card' && i.side === 'face' && i.small).length, 4);
  assert.equal(showing.ended, null);
  assert.equal(showing.items.filter((i: any) => i.moveIndex !== undefined).length, 0);
  assert.equal(model(after, false, null).ended.round, 1);
});

test('nothing in a hand, and no gate a card could open, is ever shared by touching it', async () => {
  const { told, looked, shared } = await touched({ game, players: 4, seed: 'touch-1', model, touch, secret: (i) => ['card', 'mill', 'bags', 'lanterns'].includes(i.kind), moves: 16 });
  assert.deepEqual(told.slice(0, 5), []);
  assert.ok(looked > 1000, `only ${looked} things pressed`);
  assert.deepEqual([...shared], ['seat']);
});

test('the move log is in plain words', () => {
  const say = (e: object) => describeEvent(e as GameEvent);
  assert.equal(say({ type: 'millrace.lay', on: 0, rain: 3 }), 'laid 3 rain on Alder');
  assert.equal(say({ type: 'millrace.lay', on: 0, rain: 0 }), 'laid no rain');
  assert.equal(say({ type: 'millrace.show', gate: 2, open: 4 }), 'lit a lantern: opens Cedar by 4');
  assert.equal(say({ type: 'millrace.round', round: 2, filled: [0, 1], spills: [0, 0, 0], bags: 3 }), 'Round 2: Alder and Birch filled orders. Sandbags: 3');
  assert.equal(say({ type: 'millrace.round', round: 3, filled: [], spills: [2, 0, 0], bags: 1 }), 'Round 3: no orders filled, and 2 of water went over. Sandbags: 1');
  assert.equal(say({ type: 'millrace.over', won: true }), 'Every order is filled');
  assert.equal(say({ type: 'millrace.over', won: false, end: 'flood', left: 3 }), 'The valley flooded');
  assert.equal(say({ type: 'millrace.over', won: false, end: 'time', left: 1 }), 'Out of time, with 1 order left');
  assert.equal(say({ type: 'turn-timeout' }), null);
});

test('the story says how it went, and what it says of a round happened in it', async () => {
  for (const seed of ['story-1', 'story-2', 'story-3']) {
    const { frame } = (await finished(game, 4, seed)) as { frame: Frame };
    const told = (await story(frame)) as GameStory;
    const { won } = frame.outcome!.together!;
    assert.match(told.how, won ? /to spare|last round/ : /Flooded|Out of time/);
    assert.ok(told.turns.length >= 2);
    assert.equal(Object.keys(told.best).length, 4);
    for (const t of told.turns) {
      const e = frame.log.find((l) => l.seq === t.seq)!.events.find((x) => x.type === 'millrace.round')!;
      assert.match(t.text, new RegExp(`round ${e.round}$`));
    }
  }
});
