// The known positions (positions.ts), and random play held against a second, slower reading of the dice rules.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createRng } from '@boardgamecommons/core';
import { dice } from '@boardgamecommons/tabletop';
import { BAR, keyOf, land, many, nextSteps, numbers, OFF, read, step, stepsOf, turned, turns, won, type Position } from '../src/board.ts';
import game, { type Places, type State } from '../src/index.ts';
import { POSITIONS } from './positions.ts';

const count = (text: string): number[] => {
  const men = Array<number>(26).fill(0);
  for (const at of text.split(' ')) {
    const [point, n] = at.split(':').map(Number);
    men[point] = n;
  }
  men[OFF] = 15 - men.reduce((a, b) => a + b);
  return men;
};
const placed = (men: number[]): Places => {
  let id = 0;
  return men.map((n) => Array.from({ length: n }, () => id++));
};

/** Where a turn written as `13/7*, 8/7` ends. */
function follow(p: Position, text: string): string {
  for (const part of text.split(' ')) {
    const [, way, times] = /^(.+?)(?:\((\d)\))?$/.exec(part)!;
    const stops = way.replaceAll('*', '').split('/').map((s) => (s === 'bar' ? BAR : s === 'off' ? OFF : Number(s)));
    for (let k = 0; k < Number(times ?? 1); k++) for (let i = 1; i < stops.length; i++) p = step(p, stops[i - 1], stops[i]);
  }
  return keyOf(p);
}

test('at least 40 known positions', () => assert.ok(POSITIONS.length >= 40, String(POSITIONS.length)));

for (const { name, me, them, roll, turns: known } of POSITIONS)
  test(`${name}: ${known.length} ${known.length === 1 ? 'way' : 'ways'} to play ${roll.join(' and ')}`, () => {
    const [mine, theirs] = [count(me), count(them)];
    const p = read(mine, theirs);
    const s: State = {
      seats: ['s0', 's1'], length: 1, score: [0, 0], game: 1, phase: 'move', turn: 0, men: [placed(mine), placed(theirs)],
      dice: [dice.create(2).map((d, i) => ({ ...d, value: roll[i] })), dice.create(2)], cube: null, doubling: false, crawford: 'to come', passed: [], ready: [false, false], last: null,
    };
    const legal = game.getLegalMoves(s as never, 's0') as unknown as { steps: string }[];
    const ends = legal.map((m) => keyOf(stepsOf(m.steps).reduce((at, [from, to]) => step(at, from, to), p)));
    assert.deepEqual(ends.sort(), [...new Set(known.map((t) => follow(p, t)))].sort());
    // Every one of them is accepted, and the table lets a player reach it one checker at a time.
    for (const move of legal) assert.equal(game.applyMove(s as never, 's0', move as never, createRng(name)).ok, true, JSON.stringify(move));
    assert.deepEqual([...reached(p, numbers(roll))].sort(), ends);
  });

/** Every end the table's own one-checker-at-a-time choices lead to. */
function reached(p: Position, left: number[]): Set<string> {
  const ends = new Set<string>();
  const seen = new Set<string>();
  const go = (at: Position, rest: number[]) => {
    const key = `${keyOf(at)}${rest}`;
    if (seen.has(key)) return;
    seen.add(key);
    const next = nextSteps(at, rest);
    if (!next.length && at !== p) ends.add(keyOf(at));
    for (const n of next) go(n.after, n.left);
  };
  go(p, left);
  return ends;
}

/** The rule as it is written: try every order and every checker, keep the longest, and of those with one die the larger. */
function slowly(p: Position, roll: number[]): string[] {
  const ends: { key: string; played: number[] }[] = [];
  const go = (at: Position, left: number[], played: number[]) => {
    ends.push({ key: keyOf(at), played });
    for (const die of new Set(left))
      for (let from = 1; from <= BAR; from++) {
        const to = land(at, from, die);
        if (typeof to === 'number') go(step(at, from, to), left.filter((_, i) => i !== left.indexOf(die)), [...played, die]);
      }
  };
  go(p, numbers(roll), []);
  const most = Math.max(...ends.map((e) => e.played.length));
  if (!most) return [];
  const long = ends.filter((e) => e.played.length === most);
  const top = most === 1 ? Math.max(...long.map((e) => e.played[0])) : 0;
  return [...new Set(long.filter((e) => e.played[0] >= top).map((e) => e.key))].sort();
}

test('in 3,000 rolls of random play the turns are those the rule gives when read slowly, and the table reaches every one', () => {
  const rng = createRng('slowly');
  const start = count('24:2 13:5 8:3 6:5');
  let [seen, none, one, counted] = [0, 0, 0, 0];
  for (let p = read(start, start); seen < 3000; seen++) {
    const roll = [rng.int(6) + 1, rng.int(6) + 1];
    const ways = turns(p, numbers(roll));
    const ends = ways.map((t) => keyOf(t.after)).sort();
    // A double tries every checker four times over, so only one in ten is read slowly.
    if (roll[0] !== roll[1] || seen % 10 === 0) assert.deepEqual(ends, slowly(p, roll), `${[...p]} with ${roll}`);
    assert.deepEqual([...reached(p, numbers(roll))].sort(), ends, `${[...p]} with ${roll}, one at a time`);
    if (roll[0] === roll[1] && ways[0]?.steps.length === 4) {
      const said = many(p, roll[0]);
      assert.ok(said >= ways.length && (said === ways.length || p.slice(7, BAR + 1).reduce((a, b) => a + b) < 4), `${[...p]} with ${roll}: ${said} ways counted, ${ways.length} found`);
      counted++;
    }
    if (!ways.length) none++;
    else if (ways[0].steps.length === 1) one++;
    if (ways.length) p = ways[rng.int(ways.length)].after;
    p = won(p) ? read(start, start) : turned(p);
  }
  assert.ok(none > 50 && one > 50 && counted > 100, `${none} rolls moved nothing, ${one} played one die, ${counted} doubles were counted`);
});

test('two halves of a double end wherever the whole of it can, and nowhere else', () => {
  const rng = createRng('halves');
  for (let i = 0; i < 60; i++) {
    const [me, them] = [Array<number>(26).fill(0), Array<number>(26).fill(0)];
    const die = rng.int(6) + 1;
    // Some spread out, some on the bar, and some with all but a few home.
    const far = [24, 25, 9][i % 3];
    for (let k = 0; k < 15; k++) me[1 + rng.int(far)]++;
    for (let k = 0; k < 15; k++) {
      const at = 1 + rng.int(24);
      them[me[25 - at] ? 0 : at]++;
    }
    const p = read(me, them);
    const whole = turns(p, [die, die, die, die]);
    if (whole[0]?.steps.length !== 4) continue;
    const halves = new Set(turns(p, [die, die]).flatMap(({ after }) => turns(after, [die, die]).map((t) => (assert.equal(t.steps.length, 2), keyOf(t.after)))));
    assert.deepEqual([...halves].sort(), whole.map((t) => keyOf(t.after)).sort(), `${[...p]} with ${die}s`);
  }
});
