// The Loaded Words table: where everything lies at every size, what each player may press, what is shared, and the story at the end.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { join } from 'node:path';
import { act, frameFor, hostOf, startMatch, type Game, type GameEvent, type GameStory, type MatchRecord } from '@boardgamecommons/core';
import { finished } from '../../../core/test/finished.ts';
import { touched } from '../../../presentation/test/touched.ts';
import { loadUi } from '../../hex/test/load-model.ts';
import game, { type Move, type State } from '../src/index.ts';

const [{ model }, { touch }, { describeEvent }, { story }] = await Promise.all(['model', 'touch', 'events', 'story'].map((f) => loadUi(join(import.meta.dirname, `../ui/${f}.ts`))));
const host = hostOf(game as unknown as Game);
const table = (n: number) => startMatch(host, { version: 'test', seats: Array.from({ length: n }, (_, i) => `s${i}`), bots: [], seed: 'ui' });
const move = async (rec: MatchRecord, seat: string, m: Move): Promise<MatchRecord> => {
  const res = await act(host, rec, seat, { kind: 'move', move: m });
  assert.ok(res.ok, res.ok ? '' : res.error);
  return res.rec;
};
const stateOf = (rec: MatchRecord) => rec.state as unknown as State;
async function weighing(n: number) {
  let rec = await table(n);
  for (const t of ['Brass', 'Slate']) rec = await move(rec, stateOf(rec).sides[t].loader, { kind: 'load', word: stateOf(rec).trays[t][0] });
  return rec;
}

for (const narrow of [false, true])
  test(`every size of table fits ${narrow ? 'a phone, with targets of 44 px' : 'a wide screen'}`, async () => {
    for (const n of [4, 7, 10]) {
      const rec = await weighing(n);
      for (const seat of ['s0', 's1', 's2', null]) {
        const frame = await frameFor(host, rec, seat);
        const word = stateOf(rec).trays.Brass[0];
        const picked = seat === 's0' ? JSON.stringify({ turn: '1:weigh', picks: { word } }) : null;
        const scene = model({ t: 'frame', frame, pending: null }, narrow, picked);
        for (const i of scene.items) assert.ok(i.x >= 0 && i.y >= -4 && i.x + i.w <= scene.width && i.y + i.h <= scene.height, `${i.id} is on the table`);
        for (const l of scene.labels) assert.ok(l.x >= 0 && l.x <= scene.width && l.y >= 0 && l.y <= scene.height, l.id);
        const press = scene.items.filter((i: any) => i.moveIndex !== undefined || i.select !== undefined);
        assert.equal(press.length, seat === 's0' ? 4 + 4 : seat === 's1' ? 5 : 0);
        if (narrow) assert.ok(press.every((i: any) => (Math.min(i.w, i.h) * 390) / scene.width >= 44));
        const solid = scene.items.filter((i: any) => ['word', 'notch'].includes(i.kind) || i.id.startsWith('tray:'));
        for (const a of solid) for (const b of solid) assert.ok(a === b || a.x + a.w <= b.x || b.x + b.w <= a.x || a.y + a.h <= b.y || b.y + b.h <= a.y, `${a.id} is clear of ${b.id}`);
      }
    }
  });

test('the smallest words on a TV are 28 px high', async () => {
  const scene = model({ t: 'frame', frame: await frameFor(host, await weighing(10), null), pending: null }, false, null);
  const unit = Math.min(1920 / scene.width, 1000 / scene.height);
  for (const l of scene.labels) assert.ok(l.size * unit >= 28, `${l.id} is ${(l.size * unit).toFixed(1)} px`);
});

test('a chosen word goes on your pan, and the beam leans as you try it', async () => {
  const rec = await weighing(4);
  const frame = await frameFor(host, rec, 's0');
  const word = stateOf(rec).trays.Brass[1];
  const first = model({ t: 'frame', frame, pending: null }, false, null);
  assert.equal(first.status, 'Your turn: answer with a word.');
  assert.ok(!first.items.some((i: any) => i.kind === 'notch'));
  const picked = model({ t: 'frame', frame, pending: null }, false, first.items.find((i: any) => i.id === `tray:${word}`).select);
  assert.equal(picked.status, 'Your turn: tip the scales.');
  assert.ok(picked.items.some((i: any) => i.id === 'pan:Brass:0:1' && i.word === word));
  assert.ok(!picked.items.some((i: any) => i.id === `tray:${word}`));
  const notch = picked.items.find((i: any) => i.id === 'notch:-2');
  assert.deepEqual(notch.move, { kind: 'weigh', word, tip: -2 });
  const waiting = model({ t: 'frame', frame, pending: notch.move }, false, notch.select);
  assert.equal(waiting.items.find((i: any) => i.id === 'scale:0,0').lean, -2);
  assert.equal(waiting.confirmLabel, `Tip to ${stateOf(rec).sides.Brass.load}`);
});

test('only the weigher sees which word is the secret', async () => {
  const rec = await weighing(6);
  for (const seat of [...rec.seats, null]) {
    const marks = model({ t: 'frame', frame: await frameFor(host, rec, seat), pending: null }, false, null).items.filter((i: any) => i.mark || /your team’s word/.test(i.label));
    assert.equal(marks.length, seat === 's0' || seat === 's1' ? 1 : 0, String(seat));
  }
});

test('no word on the table or in a tray is ever shared by touching it', async () => {
  const { told, looked, shared, unread } = await touched({ game, players: 6, seed: 'touch-1', model, touch, secret: (i) => ['word', 'notch', 'tray'].includes(i.kind) || i.id.startsWith('tray:'), moves: 24 });
  assert.deepEqual(told.slice(0, 5), []);
  assert.ok(looked > 1000, `only ${looked} things pressed`);
  assert.deepEqual([...shared].sort(), ['scale', 'seat', 'team']);
  assert.deepEqual([...unread], [], 'a room passes on every name');
});

test('the move log is in plain words', () => {
  const say = (e: object) => describeEvent(e as GameEvent);
  assert.equal(say({ type: 'loaded-words.load', team: 'Brass', word: 'kite' }), 'loaded kite for Slate');
  assert.equal(say({ type: 'loaded-words.weigh', load: 'kite', answer: 'crab', tip: 2 }), 'weighed much more crab than kite');
  assert.equal(say({ type: 'loaded-words.weigh', load: 'kite', answer: 'crab', tip: -1 }), 'weighed a little more kite than crab');
  assert.equal(say({ type: 'loaded-words.vote', word: 'crab' }), 'named crab');
  assert.equal(say({ type: 'loaded-words.named', team: 'Brass', named: 'crab', right: true, points: 1, word: 'crab' }), 'Brass found crab for 1 point');
  assert.equal(say({ type: 'loaded-words.named', team: 'Slate', named: 'crab', right: false, points: 0, word: null }), 'Slate named crab, which is wrong');
  assert.equal(say({ type: 'loaded-words.named', team: 'Slate', named: 'crab', right: false, points: 0, word: 'moon' }), 'Slate named crab, which is wrong. It was moon');
  assert.equal(say({ type: 'loaded-words.over', team: 'Slate' }), 'Game over: Slate won');
  assert.equal(say({ type: 'turn-timeout' }), null);
});

test('the story gives the margin, and every word it names was found as it says', async () => {
  for (const seed of ['story-1', 'story-2']) {
    const { frame } = await finished(game, 8, seed);
    const told = (await story(frame)) as GameStory;
    const [high, low] = Object.values(frame.outcome!.teamScores!).sort((a, b) => b - a);
    assert.equal(told.how, `By ${high - low}, ${high} to ${low}`);
    assert.ok(told.turns.length >= 2);
    for (const t of [...told.turns, ...Object.values(told.best)]) {
      const events = frame.log.find((e) => e.seq === t.seq)!.events.filter((e) => e.type === 'loaded-words.named');
      assert.ok(events.some((e) => t.text.includes(String(e.word)) && (e.right || /hide/.test(t.text))), t.text);
    }
  }
});
