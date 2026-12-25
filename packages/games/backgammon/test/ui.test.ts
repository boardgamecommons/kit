// The Backgammon table: where everything lies, how a turn is put together and taken back, which checker is which, and what is shared.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { join } from 'node:path';
import type { Frame, GameStory } from '@boardgamecommons/core';
import { createRng } from '@boardgamecommons/core';
import { dice } from '@boardgamecommons/tabletop';
import { finished } from '../../../core/test/finished.ts';
import { touched } from '../../../presentation/test/touched.ts';
import { loadUi } from '../../hex/test/load-model.ts';
import { describeEvent, sayEvent } from '../ui/events.ts';
import backgammon, { type Places, type State } from '../src/index.ts';

const game = backgammon as any;
const [{ model, COLOURS }, { touch }, { story }, { follow, AS_THEY_ARE }] = await Promise.all(['model', 'touch', 'story', 'checkers'].map((f) => loadUi(join(import.meta.dirname, `../ui/${f}.ts`))));
const seats = ['s0', 's1'];
const START = '24:2 13:5 8:3 6:5';
const men = (text: string): Places => {
  const at: Places = Array.from({ length: 26 }, () => []);
  let id = 0;
  for (const one of text.split(' ').filter(Boolean)) for (let k = 0; k < Number(one.split(':')[1]); k++) at[Number(one.split(':')[0])].push(id++);
  while (id < 15) at[0].push(id++);
  return at;
};
const state = (white: string, red: string, roll: number[], more: Partial<State> = {}): State => ({
  ...game.setup({ seats, rng: createRng('ui'), options: {} }), turn: 0, phase: 'move', men: [men(white), men(red)],
  dice: [dice.create(2).map((d, i) => ({ ...d, value: roll[i] })), dice.create(2)], ...more,
});
const frameOf = (s: State, seat = 's0', seq = 0, log: unknown[] = []) =>
  ({ view: s, seats, seat, activeSeats: game.activeSeats(s), legalMoves: game.getLegalMoves(s, seat), log, bots: [], seatNames: { s0: 'Priya', s1: 'Alex' }, outcome: game.outcome(s), seq }) as unknown as Frame;

/** A player at the table: `tap` does what a tap on that item comes to. */
function player(frame: Frame, narrow = false) {
  let local: string | null = null;
  let pending: any = null;
  const scene = () => model({ frame, pending }, narrow, local);
  const item = (id: string) => scene().items.find((i: any) => i.id === id);
  return {
    scene, item, pending: () => pending, local: () => local,
    tap(id: string) {
      const i = item(id);
      if (i.select !== undefined) [local, pending] = [i.select, i.move ?? null];
      else if (i.move !== undefined) pending = i.move;
    },
  };
}

const FULL = state('25:1 6:7 5:7', '25:2 13:5 8:3 6:5', [4, 2], { length: 3, score: [1, 2], cube: { value: 2, owner: 0 } });
for (const narrow of [false, true])
  for (const seat of seats)
    test(`the board fits ${narrow ? 'a phone, with points a finger can hit' : 'a wide table'}, for ${seat === 's0' ? 'White' : 'Red'}`, () => {
      for (const s of [state(START, START, [3, 1]), FULL, { ...FULL, phase: 'answer', turn: 1 } as State, { ...FULL, phase: 'between', last: { side: 0, points: 1, how: 'single' } } as State]) {
        const scene = model({ frame: frameOf(s, seat), pending: null }, narrow);
        assert.equal(new Set(scene.items.map((i: any) => i.id)).size, scene.items.length, 'every id is its own');
        for (const i of scene.items) assert.ok(i.x >= 0 && i.y >= 0 && i.x + i.w <= scene.width && i.y + i.h <= scene.height, `${i.id} is on the table`);
        const points = scene.items.filter((i: any) => i.id.startsWith('point:'));
        assert.equal(points.length, 24);
        for (const [k, a] of points.entries()) for (const b of points.slice(k + 1)) assert.ok(a.x + a.w <= b.x + 0.01 || b.x + b.w <= a.x + 0.01 || a.y + a.h <= b.y + 0.01 || b.y + b.h <= a.y + 0.01, `${a.id} is clear of ${b.id}`);
        if (narrow) assert.ok(points.every((p: any) => (Math.min(p.w, p.h) * 390) / scene.width >= 39 && (Math.max(p.w, p.h) * 390) / scene.width >= 150), 'a point is a row as long as a hand and as high as a finger');
        for (const plate of scene.items.filter((i: any) => i.kind === 'seat')) for (const p of points) assert.ok(p.x >= plate.x + plate.w || p.y >= plate.y + plate.h, `${plate.id} is clear of ${p.id}`);
      }
    });

test('checkers lie on the same points for both players, each with their own home nearest', () => {
  const s = state('24:2 13:5 8:3 6:4 5:1', START, [3, 1]);
  for (const narrow of [false, true]) {
    const [white, red] = seats.map((seat) => model({ frame: frameOf(s, seat), pending: null }, narrow).items);
    const over = (items: any[], id: string) => {
      const p = items.find((i) => i.id === id);
      return items.filter((i) => i.kind === 'man' && i.x + i.w / 2 > p.x && i.x + i.w / 2 < p.x + p.w && i.y + i.h / 2 > p.y && i.y + i.h / 2 < p.y + p.h).map((i) => i.id).sort();
    };
    for (let point = 1; point <= 24; point++) assert.deepEqual(over(white, `point:${point}`), over(red, `point:${point}`), `point ${point}`);
    assert.equal(over(white, 'point:5').length, 1);
    assert.equal(over(white, 'point:19').length, 5);
  }
});

test('a turn is put together by tapping, and only the whole of it waits for Confirm', () => {
  const p = player(frameOf(state(START, START, [3, 1])));
  const can = () => p.scene().items.filter((i: any) => /can move$/.test(i.label)).map((i: any) => i.id);
  assert.deepEqual(can(), ['point:24', 'point:13', 'point:8', 'point:6']);
  p.tap('point:8');
  assert.deepEqual(p.scene().items.filter((i: any) => i.dropTarget).map((i: any) => [i.id, i.label]), [['point:7', 'Point 7, empty, land here'], ['point:5', 'Point 5, empty, land here'], ['point:4', 'Point 4, empty, land here']]);
  p.tap('point:5');
  assert.equal(p.pending(), null, 'one die is still to play');
  assert.equal(p.scene().status, 'Your turn: 1 left to play.');
  p.tap('point:6');
  p.tap('point:5');
  assert.deepEqual(p.pending(), { kind: 'play', steps: '8/5 6/5' });
  assert.equal(p.scene().confirmLabel, 'Play 8/5, 6/5');
  assert.equal(p.scene().items.filter((i: any) => i.kind === 'die' && i.spent && i.owner === 0).length, 2);
});

test('one checker can take both numbers in one go, and a checker may be put back where it came from', () => {
  const p = player(frameOf(state(START, START, [3, 1])));
  p.tap('point:24');
  p.tap('point:20');
  assert.deepEqual(p.pending(), { kind: 'play', steps: '24/21 21/20' });
  // Picking it up again takes the turn off the table, and putting it down offers it once more.
  p.tap('point:20');
  assert.equal(p.pending(), null);
  p.tap('point:20');
  assert.ok(p.pending());
  p.tap('point:20');
  const back = p.scene().items.filter((i: any) => /put back/.test(i.label)).map((i: any) => i.id);
  assert.equal(back.length, 1);
  p.tap(back[0]);
  assert.equal(p.pending(), null);
  assert.match(p.scene().status, /left to play/);
});

test('a played die takes its step back, and everything after it', () => {
  const p = player(frameOf(state(START, START, [2, 2])));
  for (const id of ['point:13', 'point:11', 'point:13', 'point:11', 'point:6', 'point:4']) p.tap(id);
  assert.equal(p.scene().status, 'Your turn: 2 left to play.');
  const played = p.scene().items.filter((i: any) => i.kind === 'die' && i.owner === 0 && i.spent);
  assert.equal(played.length, 3);
  p.tap(played[1].id);
  assert.equal(p.scene().status, 'Your turn: three 2s left to play.');
});

test('a point that can’t be played tries the move, so that the rules say why', () => {
  const s = state(START, START, [3, 1]);
  const p = player(frameOf(s));
  p.tap('point:13');
  const far = p.item('point:2');
  assert.deepEqual([far.select, far.moveIndex], [undefined, undefined]);
  const said = game.applyMove(s, 's0', far.move, createRng('x'));
  assert.equal(said.error, 'None of your dice reaches that point.');
});

test('no checker swaps places when a turn played in another order is confirmed', () => {
  const s = state(START, START, [5, 1]);
  const before = frameOf(s);
  const p = player(before);
  for (const id of ['point:8', 'point:7', 'point:8', 'point:3']) p.tap(id);
  const move = p.pending();
  assert.equal(move.steps, '8/3 8/7', 'the rules have it the other way round');
  const where = (scene: any) => Object.fromEntries(scene.items.filter((i: any) => i.kind === 'man' && i.owner === 0).map((i: any) => [i.id, [i.x, i.y + i.raise]]));
  const laid = JSON.parse(p.local()!);
  const res = game.applyMove(s, 's0', move, createRng('swap'));
  const now = frameOf(res.state, 's0', 1, [{ seq: 1, seat: 's0', events: res.events }]);
  const shown = follow(AS_THEY_ARE, before, now, { at: 0, steps: laid.steps });
  assert.notDeepEqual(shown, AS_THEY_ARE);
  assert.deepEqual(where(model({ frame: now, pending: null }, false, null, shown)), where(p.scene()));
  assert.deepEqual(follow(AS_THEY_ARE, before, now, { at: 5, steps: [] }), AS_THEY_ARE, 'another turn changes nothing');
});

test('the cube and the match can be read at the table', () => {
  const s = state(START, START, [3, 1], { length: 3, score: [1, 0], doubling: true, cube: { value: 1, owner: null }, phase: 'roll' });
  const p = player(frameOf(s));
  assert.equal(p.scene().status, 'Your turn: roll, or double.');
  p.tap('cube');
  assert.deepEqual([p.pending(), p.scene().confirmLabel], [{ kind: 'double' }, 'Double to 2']);
  p.tap('die:0:0');
  assert.deepEqual([p.pending(), p.scene().confirmLabel], [{ kind: 'roll' }, 'Roll']);
  const asked = player(frameOf({ ...s, phase: 'answer' }, 's1'), true);
  assert.equal(asked.scene().status, 'Priya doubles to 2: take it, or drop and lose 1.');
  assert.deepEqual(asked.scene().items.filter((i: any) => i.kind === 'tag').map((i: any) => i.label), ['Take', 'Drop']);
  assert.equal(asked.item('cube').value, 2);
});

const luminance = (hex: string) => {
  const [r, g, b] = [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16) / 255).map((c) => (c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4));
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
};
test('the two colours are told apart, and stand out from the board, in every theme', () => {
  const contrast = (a: string, b: string) => (Math.max(luminance(a), luminance(b)) + 0.05) / (Math.min(luminance(a), luminance(b)) + 0.05);
  for (const [name, c] of Object.entries(COLOURS) as [string, any][]) {
    assert.ok(contrast(c.man[0], c.man[1]) >= 7, `${name}: White and Red`);
    for (const k of [0, 1]) {
      assert.ok(contrast(c.man[k], c.line[k]) >= 3, `${name}: the rings on ${k}`);
      for (const ground of [c.felt, ...c.points]) assert.ok(Math.max(contrast(c.man[k], ground), contrast(c.line[k], ground)) >= 3, `${name}: ${k} on ${ground}`);
    }
  }
});

test('nothing a player could move, or has moved and not confirmed, is ever shared by touching it', async () => {
  const { told, looked, shared, unread } = await touched({ game, players: 2, seed: 'touch-1', model, touch, secret: (i) => i.kind === 'point' && i.men === 0, moves: 40 });
  assert.deepEqual(told.slice(0, 5), []);
  assert.deepEqual([...unread], [], 'a room passes on every name');
  assert.ok(looked > 1000, `only ${looked} things pressed`);
  assert.ok(shared.has('point') && shared.has('dice'), [...shared].join());
});

test('the story says how it was won, with the hits and doubles that made the difference', async () => {
  const one = (await story((await finished(game, 2, 'story-1')).frame)) as GameStory;
  assert.match(one.how, /^(With \d+ checkers? left to beat|\d points, with a (gammon|backgammon))$/);
  assert.equal(one.turns.length, 3);
  assert.deepEqual(Object.keys(one.best).sort(), seats);
  const match = (await story((await finished(game, 2, 'story-2', { length: 'to3', cube: true })).frame)) as GameStory;
  assert.match(match.how, /^\d+ to [0-2] in \d games?$/);
  assert.ok(match.turns.some((t) => /won \d points?/.test(t.text)));
});

test('the move log is in plain words', () => {
  const names = { s0: 'Priya', s1: 'Alex' };
  const say = (e: object) => describeEvent(e as any, names);
  const moved = { type: 'moved', seat: 's0', dice: [5, 2], steps: [{ from: 25, to: 20, hit: true }, { from: 2, to: 0 }] };
  assert.equal(say(moved), 'rolled 5 and 2: bar/20*, 2/off');
  assert.equal(sayEvent(moved as any, names), 'rolled 5 and 2: the bar to 20, hitting, 2 off');
  assert.equal(say({ type: 'stuck', seat: 's1', dice: [6, 6] }), 'Alex rolled 6 and 6 and couldn’t move');
  assert.equal(say({ type: 'doubled', seat: 's0', to: 4 }), 'offered to double to 4');
  assert.equal(say({ type: 'won', seat: 's1', points: 2, how: 'gammon' }), 'Alex won 2 points with a gammon');
  assert.equal(say({ type: 'turn-timeout' }), null);
});

test('a double played in halves shows all four dice, and which of them are played', () => {
  const spread = '3:1 4:1 5:1 7:1 8:1 10:1 11:1 13:1 14:1 16:1 17:1 19:1 20:1 22:1 23:1';
  for (const [half, says, spent] of [[1, 'Your turn: play four 1s, two at a time.', []], [2, 'Your turn: play the other two 1s.', [0, 1]]] as const) {
    const s = state(spread, '1:15', [1, 1], { half });
    const p = player(frameOf(s));
    const played = () => p.scene().items.filter((i: any) => i.id.startsWith('die:0:') && i.spent).map((i: any) => Number(i.id.at(-1)));
    assert.equal(p.scene().status, says);
    assert.deepEqual(played(), spent);
    for (const id of ['point:23', 'point:22', 'point:20', 'point:19']) p.tap(id);
    assert.equal(p.pending()?.steps, '23/22 20/19', 'two checkers are the whole move');
    assert.equal(played().length, spent.length + 2);
    if (half === 2) assert.equal(p.item('die:0:0').select, undefined, 'what was confirmed stays');
  }
});
