// The motion engine decides where every piece is, for both renderers, so it is tested as plain numbers: no browser and no clock.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { Motion, type SyncOptions } from '../src/motion.ts';
import type { Item, Scene } from '../src/scene.ts';

const item = (id: string, x: number, more: Partial<Item> = {}): Item => ({ id, kind: 'card', x, y: 0, w: 10, h: 10, label: id, ...more });
const scene = (...items: Item[]): Scene => ({ width: 100, height: 100, status: '', items });
const opts = (more: Partial<SyncOptions> = {}): SyncOptions => ({ move: true, drag: null, hover: null, height: () => 1, ...more });
const pose = (m: Motion, id: string) => m.poses().find((p) => p.id === id)!;
const rest = (m: Motion) => {
  for (let i = 0; i < 200 && m.busy; i++) m.tick(16);
  assert.ok(!m.busy, 'it comes to rest');
};

test('the first scene is simply there; a piece that then moves travels and arrives', () => {
  const m = new Motion();
  const a = scene(item('a', 0));
  m.sync(a, null, opts());
  assert.equal(pose(m, 'a').x, 5);
  const b = scene(item('a', 80));
  m.sync(b, a, opts());
  m.tick(60);
  const { x, up } = pose(m, 'a');
  assert.ok(x > 5 && x < 85, `part way at ${x}`);
  assert.ok(up > 0, 'and off the table');
  rest(m);
  assert.deepEqual([pose(m, 'a').x, pose(m, 'a').up], [85, 0]);
});

test('one piece under two item ids is one piece: a card goes from the hand to the table', () => {
  const m = new Motion();
  const hand = scene(item('hand:7', 0, { piece: 'card:7' }));
  const table = scene(item('trick', 50, { piece: 'card:7' }));
  m.sync(hand, null, opts());
  m.sync(table, hand, opts());
  assert.equal(m.poses().length, 1);
  assert.equal(pose(m, 'card:7').x, 5, 'it starts where it was');
  rest(m);
  assert.equal(pose(m, 'card:7').x, 55);
});

test('a new piece comes from its `from`, and one that leaves goes to its `to` and is gone', () => {
  const m = new Motion();
  const before = scene(item('deck', 0), item('old', 40, { to: 'deck' }));
  const after = scene(item('deck', 0), item('new', 80, { from: 'deck' }));
  m.sync(before, null, opts());
  m.sync(after, before, opts());
  assert.equal(pose(m, 'new').x, 5);
  assert.ok(pose(m, 'old'), 'the old one is still on its way');
  rest(m);
  assert.equal(pose(m, 'new').x, 85);
  assert.equal(pose(m, 'old'), undefined);
});

test('a piece turns over half way, so neither face shows on the wrong side', () => {
  const m = new Motion();
  const back = scene(item('c', 0, { side: 'back' }));
  const face = scene(item('c', 0, { side: 'face' }));
  m.sync(back, null, opts());
  m.sync(face, back, opts());
  m.tick(100);
  assert.equal(pose(m, 'c').item.side, 'back');
  assert.ok(pose(m, 'c').turn < 1);
  m.tick(100);
  assert.equal(pose(m, 'c').item.side, 'face');
  rest(m);
  assert.equal(pose(m, 'c').turn, 1);
});

test('turning takes the short way round', () => {
  const m = new Motion();
  const a = scene(item('l', 0, { tilt: 270 }));
  const b = scene(item('l', 0, { tilt: 0 }));
  m.sync(a, null, opts());
  m.sync(b, a, opts());
  for (let i = 0; i < 40; i++) {
    m.tick(16);
    const { tilt } = pose(m, 'l');
    assert.ok(tilt >= -90.01 && tilt <= 0.01, `a quarter turn never passes ${tilt}`);
  }
});

test('with motion off everything is in place at once, even a journey already begun', () => {
  const m = new Motion();
  const a = scene(item('a', 0));
  const b = scene(item('a', 80), item('b', 40, { from: 'a' }));
  m.sync(a, null, opts());
  m.sync(b, a, opts());
  m.tick(30);
  m.sync(b, b, opts({ move: false }));
  assert.ok(!m.busy);
  assert.deepEqual(m.poses().map((p) => [p.id, p.x, p.alpha]), [['a', 85, 1], ['b', 45, 1]]);
  m.sync(a, b, opts({ move: false }));
  assert.deepEqual(m.poses().map((p) => p.id), ['a']);
});

test('a chosen card lies over its neighbours; a chosen place on the board stays under what stands on it', () => {
  const m = new Motion();
  const s = scene(item('place', 0, { kind: 'place', selected: true }), item('chosen', 0, { selected: true }), item('beside', 5));
  m.sync(s, null, opts({ height: (i) => (i.kind === 'place' ? 0 : 1) }));
  assert.deepEqual(m.poses().map((p) => p.id), ['place', 'beside', 'chosen']);
});

test('a dragged piece is under the pointer, above everything, and goes home when let go', () => {
  const m = new Motion();
  const s = scene(item('a', 0), item('b', 40));
  m.sync(s, null, opts());
  m.sync(s, s, opts({ drag: { id: 'a', dx: 30, dy: 20 } }));
  assert.deepEqual([pose(m, 'a').x, pose(m, 'a').y], [35, 25]);
  assert.equal(m.poses().at(-1)!.id, 'a');
  m.sync(s, s, opts());
  rest(m);
  assert.deepEqual([pose(m, 'a').x, pose(m, 'a').y], [5, 5]);
});

test('a piece that leaves goes where the new scene says, not where the old one guessed', () => {
  const m = new Motion();
  const seats = [item('ada', 0), item('ben', 90)];
  const before = scene(...seats, item('coins', 50, { to: 'ada' }));
  m.sync(before, null, opts());
  m.sync({ ...scene(...seats), gone: { coins: 'ben' } }, before, opts());
  m.tick(300);
  assert.ok(pose(m, 'coins').x > 55, 'towards Ben');
});

test('a shake rattles every loose piece, and each ends exactly where it was', () => {
  const m = new Motion();
  const s = scene(item('board', 0), item('a', 20, { tilt: 90 }), item('b', 40), item('held', 60));
  const o = opts({ height: (i) => (i.id === 'board' ? 0 : 1), drag: { id: 'held', dx: 3, dy: 4 } });
  m.sync(s, null, o);
  rest(m);
  const before = structuredClone(m.poses());
  m.shake({ seed: 4321, power: 1 });
  m.tick(120);
  const during = m.poses();
  for (const [i, p] of during.entries()) {
    const moved = p.x !== before[i].x || p.y !== before[i].y || p.up !== before[i].up;
    assert.equal(moved, ['a', 'b'].includes(p.id), p.id);
  }
  rest(m);
  assert.deepEqual(m.poses(), before);
});

test('the same seed is the same rattle, another is not, and a piece that moves meanwhile still arrives', () => {
  const run = (seed: number) => {
    const m = new Motion();
    const a = scene(item('a', 0));
    m.sync(a, null, opts());
    m.shake({ seed, power: 0.5 });
    m.sync(scene(item('a', 80)), a, opts());
    m.tick(100);
    const { x, y } = pose(m, 'a');
    rest(m);
    assert.deepEqual([pose(m, 'a').x, pose(m, 'a').y, pose(m, 'a').tilt], [85, 5, 0]);
    return `${x} ${y}`;
  };
  assert.equal(run(7), run(7));
  assert.notEqual(run(7), run(8));
});

test('turning motion off part way stops a shake at once', () => {
  const m = new Motion();
  const s = scene(item('a', 0));
  m.sync(s, null, opts());
  m.shake({ seed: 1, power: 1 });
  m.tick(100);
  m.sync(s, s, opts({ move: false }));
  assert.deepEqual([pose(m, 'a').x, pose(m, 'a').up, m.busy], [5, 0, false]);
});

test('wood, stone and ceramic pieces settle once at any frame rate, without overshooting', () => {
  for (const [kind, stuff] of [['man', 'wood'], ['stone', 'stone'], ['domino', 'tile']] as const) {
    for (const ms of [1000 / 12, 1000 / 120]) {
      const m = new Motion();
      const a = scene(item('piece', 0, { kind, stuff }));
      const b = scene(item('piece', 80, { kind, stuff }));
      m.sync(a, null, opts());
      m.sync(b, a, opts());
      let x = 5;
      for (let i = 0; i < 100 && m.busy; i++) {
        m.tick(ms);
        const p = pose(m, 'piece');
        assert.ok(x <= p.x && p.x <= 85);
        x = p.x;
        if (m.landings.length) assert.equal(p.up, 0);
      }
      assert.deepEqual([x, m.busy, m.landings.map((l) => l.stuff)], [85, false, [stuff]]);
    }
  }
});

test('a dropped man keeps the force of release, with no second impact on acknowledgement', () => {
  for (const muted of [false, true]) {
    const m = new Motion();
    const man = item('pawn', 0, { kind: 'man', stuff: 'wood' });
    const a = scene(man);
    const b = scene({ ...man, x: 80 });
    m.sync(a, null, opts());
    m.sync(a, a, opts({ drag: { id: man.id, dx: 75, dy: 0, up: 8 } }));
    m.sync(a, a, opts({ muted, drag: { id: man.id, dx: 80, dy: 0, vx: 1600, down: { x: 85, y: 5 } } }));
    m.tick(170);
    m.sync(b, a, opts({ muted }));
    m.tick(60);
    assert.equal(pose(m, man.id).scale < 1, !muted);
    rest(m);
    assert.deepEqual(m.landings, [{ id: man.id, x: 85, mine: true, hard: 1, stuff: 'wood' }]);
    assert.equal(pose(m, man.id).scale, 1);
  }
});

test('instant placement plays the material cue once and leaves no moving piece', () => {
  const m = new Motion();
  const a = scene(item('seat', 0, { kind: 'seat' }));
  const b = scene(...a.items, item('black', 80, { from: 'seat', kind: 'stone', stuff: 'stone' }));
  m.sync(a, null, opts({ move: false }));
  m.sync(b, a, opts({ move: false }));
  m.sync(b, b, opts({ move: false }));
  assert.deepEqual([pose(m, 'black').x, m.busy, m.landings.length], [85, false, 1]);
});
