// Other players' hands: what a finger means, where it lands on another screen, and what is shown.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { actsFor } from '../src/hands/acts.ts';
import { Gesture, HOLD_MS, type GestureEvent } from '../src/hands/gesture.ts';
import { Hands, LOST_MS } from '../src/hands/hands.ts';
import { spotOf, startsAt, touchAt, type Touch, type TouchTable } from '../src/hands/touch.ts';

const said = (f: (g: Gesture) => void) => {
  const out: GestureEvent[] = [];
  f(new Gesture((e) => out.push(e)));
  return out;
};

test('a tap knocks, a hold points and a slide points at once', () => {
  assert.deepEqual(said((g) => (g.press(0, 0, 0), g.move(3, 2, 40), g.lift(90))), ['knock']);
  assert.deepEqual(said((g) => (g.press(0, 0, 0), g.tick(HOLD_MS), g.lift(900))), ['point', 'end']);
  assert.deepEqual(said((g) => (g.press(0, 0, 0), g.move(20, 0, 40), g.lift(90))), ['point', 'end']);
});

test('a quick wiggle waves once, and a slow one or a straight slide does not', () => {
  const wiggle = (ms: number) => said((g) => {
    g.press(0, 0, 0);
    [30, 0, 30, 0].forEach((x, i) => g.move(x, 0, (i + 1) * ms));
    g.lift(5 * ms);
  });
  assert.deepEqual(wiggle(100), ['point', 'wave', 'end']);
  assert.deepEqual(wiggle(900), ['point', 'end']);
  assert.deepEqual(said((g) => (g.press(0, 0, 0), g.move(40, 0, 20), g.move(90, 0, 40), g.move(200, 0, 60), g.lift(80))), ['point', 'end']);
});

test('a finger the browser takes away never knocks', () => {
  assert.deepEqual(said((g) => (g.press(0, 0, 0), g.cancel(), g.lift(10))), []);
  assert.deepEqual(said((g) => (g.press(0, 0, 0), g.move(20, 0, 40), g.cancel())), ['point', 'end']);
});

/** Four players round a table 200 across, with `me` nearest. */
const round = (me: number, boxes: TouchTable['boxes'] = []): TouchTable => ({
  seats: Object.fromEntries([0, 1, 2, 3].map((k) => [`s${(me + k) % 4}`, [{ x: 100, y: 200 }, { x: 0, y: 100 }, { x: 100, y: 0 }, { x: 200, y: 100 }][k]])),
  top: { x: 100, y: 100, rx: 100, ry: 100 },
  boxes,
});

test('a touch on the bare table is in front of the same player on every screen', () => {
  const at = touchAt(round(0), 's0', 100, 150)!;
  assert.deepEqual(at, { x: 0.5, y: 0 });
  const near = (p: { x: number; y: number } | null, x: number, y: number) => assert.ok(p && Math.hypot(p.x - x, p.y - y) < 1.5, JSON.stringify(p));
  near(spotOf(round(0), 's0', at), 100, 150);
  near(spotOf(round(1), 's0', at), 150, 100); // on their right
  near(spotOf(round(2), 's0', at), 100, 50); // across from them
  near(spotOf(round(3), 's0', at), 50, 100); // on their left
});

test('bare table that is private or open to choose in another view leaves the hand by its player', () => {
  const at = touchAt(round(0), 's0', 100, 150)!;
  for (const box of [{ x: 90, y: 40, w: 20, h: 20 }, { x: 90, y: 40, w: 20, h: 20, name: 'cell', choice: true }]) {
    assert.deepEqual(spotOf(round(2, [box]), 's0', at), { x: 100, y: 8 });
    assert.deepEqual(spotOf(round(2, [{ ...box, y: 52 }]), 's0', at), { x: 100, y: 8 }, 'just outside it reads as on it');
  }
});

test('a thing keeps its name wherever each player sees it, and one that is missing shows nothing', () => {
  const card = (x: number) => [{ x, y: 90, w: 20, h: 20, name: 'trick:s1' }];
  assert.deepEqual(touchAt(round(0, card(40)), 's0', 50, 100), { on: 'trick:s1' });
  assert.deepEqual(spotOf(round(2, card(140)), 's0', { on: 'trick:s1' }), { x: 150, y: 100 });
  assert.equal(spotOf(round(2), 's0', { on: 'trick:s1' }), null);
});

test('nothing is shared from a private thing, a choice, near either, or off the table', () => {
  const secret = [{ x: 90, y: 90, w: 20, h: 20 }];
  const choice = [{ x: 90, y: 90, w: 20, h: 20, name: 'player', choice: true }];
  for (const boxes of [secret, choice]) {
    assert.equal(touchAt(round(0, boxes), 's0', 100, 100), null);
    assert.equal(touchAt(round(0, boxes), 's0', 115, 100, 10), null);
    assert.notEqual(touchAt(round(0, boxes), 's0', 125, 100, 10), null);
    // Something shareable on top does not open what is under it.
    assert.equal(touchAt(round(0, [...boxes, { x: 95, y: 95, w: 10, h: 10, name: 'token' }]), 's0', 100, 100), null);
  }
  assert.equal(touchAt(round(0), 's0', 195, 195), null);
  assert.equal(spotOf(round(0), 's1', { x: 40, y: 0 }), null);
  assert.equal(spotOf(round(0), 's1', { x: NaN, y: 0 }), null);
});

test('a tap that already means something is left alone, and so is a finger under an aiming lens', () => {
  const t = round(0, [{ x: 90, y: 90, w: 20, h: 20, name: 'stone', press: true }, { x: 20, y: 90, w: 20, h: 20, name: 'bag', press: true, choice: true }]);
  assert.equal(startsAt(t, 's0', 150, 100), 'tap');
  assert.equal(startsAt(t, 's0', 100, 100), 'hold');
  assert.equal(startsAt(t, 's0', 30, 100), null);
  assert.equal(startsAt({ ...t, aim: 60 }, 's0', 150, 100), null);
});

test('a finger slid onto a shared thing shares it, however close a choice is', () => {
  const t = round(0, [{ x: 90, y: 90, w: 20, h: 20, name: 'stone' }, { x: 110, y: 90, w: 20, h: 20, name: 'empty', choice: true }]);
  assert.deepEqual(touchAt(t, 's0', 105, 100, 10), { on: 'stone' });
  assert.equal(touchAt(t, 's0', 112, 100, 10), null);
  assert.equal(startsAt(t, 's0', 105, 100, 10), null);
});

const spot: Touch = { x: 0.5, y: 0 };
const look = (h: Hands, now: number, still = false) => h.look(round(0), now, still);

test('a pointing hand appears, glides, and leaves when the finger lifts', () => {
  const h = new Hands();
  h.hear('s1', { t: 'touch', at: spot }, 0);
  look(h, 0);
  assert.equal(look(h, 200).hands[0].pose, 'point');
  h.hear('s1', { t: 'touch', at: { x: 0.2, y: 0 } }, 210);
  const [a, b] = [look(h, 230).hands[0].x, look(h, 1000).hands[0].x];
  assert.ok(a > 50 && a < 80 && b > a, `${a} ${b}`);
  h.hear('s1', { t: 'touch', at: null }, 1010);
  assert.equal(look(h, 1300).hands.length, 0);
  look(h, 1301);
  assert.equal(h.busy, false);
});

test('a hand whose player has gone quiet does not stay on the table', () => {
  const h = new Hands();
  h.hear('s1', { t: 'touch', at: spot }, 0);
  look(h, 300);
  look(h, LOST_MS + 1);
  assert.equal(look(h, LOST_MS + 400).hands.length, 0);
});

test('a muted player is not shown, and muting one clears their hand and knock at once', () => {
  const h = new Hands();
  h.hear('s1', { t: 'touch', at: spot }, 0);
  h.hear('s1', { t: 'knock', at: spot }, 10);
  h.hear('s2', { t: 'touch', at: spot }, 10);
  h.hide(new Set(['s1']));
  const seen = look(h, 200);
  assert.deepEqual([seen.hands.map((x) => x.seat), seen.ripples.length], [['s2'], 0]);
  for (const m of [{ t: 'touch', at: spot }, { t: 'knock', at: spot }, { t: 'wave' }] as const) assert.equal(h.hear('s1', m, 300), false);
  assert.deepEqual(look(h, 500).hands.map((x) => x.seat), ['s2']);
});

test('a burst of knocks is one knock', () => {
  const h = new Hands();
  const heard = Array.from({ length: 50 }, (_, i) => h.hear('s1', { t: 'knock', at: spot }, i * 5));
  assert.equal(heard.filter(Boolean).length, 1);
  assert.equal(look(h, 260).ripples.length, 1);
});

test('a knock and a wave show from a player whose hand was not on the table, then end', () => {
  for (const [m, pose, ms] of [[{ t: 'knock', at: spot }, 'fist', 900], [{ t: 'wave' }, 'open', 1700]] as const) {
    const h = new Hands();
    h.hear('s1', m, 0);
    look(h, 0);
    assert.equal(look(h, 200).hands[0]?.pose, pose);
    look(h, ms);
    assert.equal(look(h, ms + 1).hands.length, 0);
    look(h, ms + 2);
    assert.equal(h.busy, false, pose);
  }
});

test('with motion off a hand never lifts, rocks or slides', () => {
  const h = new Hands();
  h.hear('s1', { t: 'touch', at: spot }, 0);
  h.hear('s1', { t: 'wave' }, 0);
  const first = look(h, 200, true).hands[0];
  assert.deepEqual([first.lift, first.rock, first.alpha], [0, 0, 1]);
  h.hear('s1', { t: 'touch', at: { x: 0.2, y: 0 } }, 210);
  assert.equal(look(h, 230, true).hands[0].x, first.x);
  assert.ok(Math.abs(look(h, 800, true).hands[0].x - 80) < 1);
});

test('two hands come in from their own sides, meet in the middle and part', () => {
  const h = new Hands();
  h.hear('s1', { t: 'raise' }, 0);
  look(h, 0);
  assert.deepEqual(look(h, 3000).hands.map((x) => [x.seat, x.pose]), [['s1', 'open']]);
  h.hear('s2', { t: 'five', with: 's1' }, 3000);
  const apart = (t: number, still = false) => {
    const [a, b] = look(h, t, still).hands;
    return Math.hypot(a.x - b.x, a.y - b.y);
  };
  assert.ok(apart(3385) < 20, 'they meet');
  assert.ok(apart(3385) < apart(3100) && apart(3385) < apart(3900));
  assert.equal(apart(3300, true), apart(3700, true), 'with motion off they are simply together');
  look(h, 4200);
  assert.equal(h.busy, false);
});

test('a high five with a muted player shows neither hand, and neither does their nudge', () => {
  const h = new Hands();
  h.hide(new Set(['s1']));
  assert.equal(h.hear('s2', { t: 'five', with: 's1' }, 0), false);
  assert.equal(h.hear('s1', { t: 'nudge', to: 's0' }, 0), false);
  assert.equal(h.hear('s1', { t: 'raise' }, 0), false);
  assert.equal(h.busy, false);
});

test('a hand held up comes down when its high five is with a muted player', () => {
  for (const [from, met] of [['s1', 's2'], ['s2', 's1']]) {
    const h = new Hands();
    h.hide(new Set(['s1']));
    h.hear('s2', { t: 'raise' }, 0);
    assert.equal(h.busy, true);
    assert.equal(h.hear(from, { t: 'five', with: met }, 100), false);
    look(h, 200);
    assert.equal(h.busy, false);
  }
});

test('a nudge taps in front of the player whose turn it is', () => {
  const h = new Hands();
  h.hear('s2', { t: 'nudge', to: 's0' }, 0);
  const [one] = look(h, 600).hands;
  assert.ok(one.seat === 's2' && Math.hypot(one.x - 100, one.y - 200) < 40, `${one.x} ${one.y}`);
});

test('a figure does what its player’s hand does, and both do in a high five', () => {
  assert.deepEqual(actsFor('a', { t: 'knock', at: { x: 0, y: 0 } }), [['a', 'knock']]);
  assert.deepEqual(actsFor('a', { t: 'wave' }), [['a', 'wave']]);
  assert.deepEqual(actsFor('a', { t: 'nudge', to: 'b' }), [['a', 'point', 'b']]);
  assert.deepEqual(actsFor('a', { t: 'five', with: 'b' }), [['a', 'high-five', 'b'], ['b', 'high-five', 'a']]);
  // A resting finger is told again and again, and a hand held up may never be met.
  for (const m of [{ t: 'touch', at: { x: 0, y: 0 } }, { t: 'raise' }] as const) assert.deepEqual(actsFor('a', m), []);
});
