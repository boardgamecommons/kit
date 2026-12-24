// A match of Backgammon: the opening roll, what is refused and why, the cube, and how games and matches are scored and end.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createRng, type Rng } from '@boardgamecommons/core';
import { dice } from '@boardgamecommons/tabletop';
import { notation, written } from '../src/board.ts';
import backgammon, { mayDouble, type Move, type Places, type Side, type State } from '../src/index.ts';

const game = backgammon as any;
const seats = ['s0', 's1'];
const setup = (options: object = {}, seed = 'rules'): State => game.setup({ seats, rng: createRng(seed), options: { length: 'one', cube: false, ...options } });

const men = (text: string): Places => {
  const at: Places = Array.from({ length: 26 }, () => []);
  let id = 0;
  for (const one of text.split(' ').filter(Boolean)) {
    const [point, n] = one.split(':').map(Number);
    for (let k = 0; k < n; k++) at[point].push(id++);
  }
  while (id < 15) at[0].push(id++);
  return at;
};
const showing = (...values: number[]) => dice.create(2).map((d, i) => ({ ...d, value: values[i] }));
const table = (white: string, red: string, roll: [number, number], more: Partial<State> = {}): State => ({ ...setup(), turn: 0, phase: 'move', men: [men(white), men(red)], dice: [showing(...roll), showing(0, 0)], ...more });
/** Dice that fall as told, over and over. */
const falls = (...values: number[]): Rng => {
  let k = 0;
  return { next: () => 0, int: () => values[k++ % values.length] - 1 } as unknown as Rng;
};
function act(s: State, seat: string, move: Move, rng: Rng = createRng('x')): { state: State; events: any[] } {
  assert.ok(game.getLegalMoves(s, seat).some((m: Move) => JSON.stringify(m) === JSON.stringify(move)), `${JSON.stringify(move)} is legal`);
  const res = game.applyMove(s, seat, move, rng);
  assert.ok(res.ok, res.error);
  return res;
}
const refused = (s: State, seat: string, move: unknown): string => {
  const res = game.applyMove(s, seat, move, createRng('x'));
  assert.equal(res.ok, false);
  return res.error;
};
const plays = (...steps: [number, number][]): Move => ({ kind: 'play', steps: written(steps) });

test('the higher of one die each goes first and plays both, never a double, and each side starts about half the games', () => {
  const first = [0, 0];
  for (let i = 0; i < 400; i++) {
    const s = setup({}, `open-${i}`);
    const [a, b] = s.dice[s.turn].map((d) => d.value);
    assert.notEqual(a, b);
    assert.equal(a > b ? 0 : 1, s.turn, 'White’s die is the first of the two');
    assert.deepEqual(s.men.map((p) => p.flat().length), [15, 15]);
    first[s.turn]++;
  }
  assert.ok(Math.min(...first) > 160, String(first));
});

/** Every checker by itself, and nothing in the way: 2,140 ways to play double 1s, the most a search found. */
const SPREAD = '3:1 4:1 5:1 7:1 8:1 10:1 11:1 13:1 14:1 16:1 17:1 19:1 20:1 22:1 23:1';

test('a double with too many ways to play it at once is played two checkers at a time', () => {
  const before = table('1:15', SPREAD, [2, 1]);
  const { state: first } = act(before, 's0', game.getLegalMoves(before, 's0')[0], falls(1, 1));
  assert.deepEqual([first.turn, first.half, first.dice[1].map((d) => d.value)], [1, 1, [1, 1]]);
  assert.ok(game.getLegalMoves(first, 's1').length < 150);
  assert.equal(refused(first, 's1', plays([23, 22], [22, 21], [21, 20], [20, 19])), 'You have played all your dice.');
  const { state: second, events } = act(first, 's1', plays([23, 22], [22, 21]));
  assert.deepEqual([second.turn, second.half, second.dice], [1, 2, first.dice], 'the same player goes on with the same dice');
  assert.deepEqual([events.length, events[0].half], [1, 1]);
  const { state: after, events: more } = act(second, 's1', plays([21, 20], [20, 19]));
  assert.deepEqual([after.turn, 'half' in after, more[0].half], [0, false, 2]);
  const usual = table('24:2 13:5 8:3 6:5', '24:2 13:5 8:3 6:5', [2, 1]);
  assert.equal('half' in act(usual, 's0', plays([13, 11], [6, 5]), falls(1, 1)).state, false);
});

test('a refused turn says why', () => {
  const s = table('24:2 13:5 8:3 6:5', '24:2 13:5 8:3 6:5', [5, 3]);
  assert.equal(refused(s, 's1', plays([13, 8], [8, 5])), 'It is not your turn yet.');
  assert.equal(refused(s, 's0', { kind: 'roll' }), 'Move your checkers.');
  assert.equal(refused(s, 's0', { kind: 'double' }), 'There is no doubling in this game.');
  assert.equal(refused(s, 's0', plays([7, 4])), 'You have no checker there.');
  assert.equal(refused(s, 's0', plays([24, 19])), 'They hold that point with two or more checkers.');
  assert.equal(refused(s, 's0', plays([13, 9])), 'None of your dice reaches that point.');
  assert.equal(refused(s, 's0', plays([13, 16])), 'Your checkers move the other way.');
  assert.equal(refused(s, 's0', plays([8, 3])), 'You still have a die to play.');
  assert.equal(refused(s, 's0', plays([8, 3], [6, 3], [6, 3])), 'You have played all your dice.');
  assert.equal(refused(s, 's0', plays([6, 1])), 'They hold that point with two or more checkers.');
  assert.equal(refused(s, 's0', plays([6, 0])), 'Bring all your checkers home before you take one off.');
  for (const junk of [null, 7, 'play', {}, { kind: 'play' }, { kind: 'play', steps: '' }, { kind: 'play', steps: [[13, 8]] }, { kind: 'play', steps: '13' }, { kind: 'play', steps: '99/-4' }, { kind: 'play', steps: '99/98' }, { kind: 'play', steps: '13/8 '.repeat(9) }]) assert.ok(refused(s, 's0', junk));
  const bar = table('25:1 13:5 8:4 6:5', '24:2 13:5 8:3 6:5', [4, 3]);
  assert.equal(refused(bar, 's0', plays([13, 9])), 'Your checker on the bar has to come in first.');
  const either = table('20:1', '16:2 13:5 8:3 6:5', [6, 5]);
  assert.equal(refused(either, 's0', plays([20, 15])), 'Only one die can be played, and it has to be the larger.');
  const both = table('18:1 7:1', '12:2 23:2 24:2 6:5 4:4', [5, 1]);
  assert.equal(refused(both, 's0', plays([7, 6])), 'You have to play as many dice as you can, and that would leave one unplayed.');
});

test('a roll that moves nothing passes the turn, and says so', () => {
  const s = table('24:2 13:5 8:2 7:1 6:3 5:2', '13:5 8:3 6:5 18:1 24:1', [6, 1]);
  const { state, events } = act(s, 's0', plays([13, 7], [8, 7]), falls(6, 6, 3, 2));
  assert.deepEqual(events.map((e) => e.type), ['moved', 'stuck']);
  assert.deepEqual([state.turn, state.dice[0].map((d) => d.value), state.men[1][25].length], [0, [3, 2], 1]);
  assert.deepEqual(state.passed, [{ type: 'stuck', seat: 's1', dice: [6, 6] }]);
});

const WINS: [string, string, State['last']][] = [
  ['one point when the loser has taken one off', '1:1', { side: 0, points: 1, how: 'single' } as const, '6:14'],
  ['a gammon when they have taken off none', '1:1', { side: 0, points: 2, how: 'gammon' } as const, '6:10 18:5'],
  ['a backgammon with one on the bar', '1:1', { side: 0, points: 3, how: 'backgammon' } as const, '6:14 25:1'],
  ['a backgammon with one in the winner’s home', '1:1', { side: 0, points: 3, how: 'backgammon' } as const, '6:14 19:1'],
].map(([name, white, last, red]) => [name as string, `${white}|${red}`, last as State['last']]);
for (const [name, at, last] of WINS)
  test(name, () => {
    const [white, red] = at.split('|');
    const { state } = act(table(white, red, [2, 1]), 's0', plays([1, 0]));
    assert.deepEqual(state.last, last);
    assert.deepEqual(game.outcome(state), { winners: ['s0'], scores: { s0: last!.points, s1: 0 } });
    assert.deepEqual([game.activeSeats(state), game.getLegalMoves(state, 's0')], [[], []]);
    assert.match(refused(state, 's0', plays([1, 0])), /The game is over/);
    // The cube multiplies it.
    const cubed = act(table(white, red, [2, 1], { cube: { value: 4, owner: 1 }, doubling: true }), 's0', plays([1, 0])).state;
    assert.equal(cubed.last!.points, last!.points * 4);
  });

test('the cube: only before a roll, taken or dropped, and then only its owner may turn it', () => {
  let s = table('24:2 13:5 8:3 6:5', '24:2 13:5 8:3 6:5', [3, 1], { cube: { value: 1, owner: null }, doubling: true });
  assert.match(refused(s, 's0', { kind: 'double' }), /before you roll/);
  s = act(s, 's0', plays([8, 5], [6, 5])).state;
  assert.deepEqual([s.phase, s.turn, game.getLegalMoves(s, 's1')], ['roll', 1, [{ kind: 'roll' }, { kind: 'double' }]]);
  s = act(s, 's1', { kind: 'double' }).state;
  assert.deepEqual([game.activeSeats(s), game.getLegalMoves(s, 's0')], [['s0'], [{ kind: 'take' }, { kind: 'drop' }]]);
  assert.match(refused(s, 's0', { kind: 'roll' }), /Take the double/);
  const dropped = act(s, 's0', { kind: 'drop' }).state;
  assert.deepEqual(dropped.last, { side: 1, points: 1, how: 'dropped' }, 'dropping loses what it was worth before');
  s = act(s, 's0', { kind: 'take' }, falls(2, 1)).state;
  assert.deepEqual([s.cube, s.phase, s.turn], [{ value: 2, owner: 0 }, 'move', 1], 'the one who doubled rolls');
  s = act(s, 's1', plays([24, 22], [24, 23]), falls(1, 2)).state;
  assert.deepEqual([s.phase, s.turn], ['roll', 0], 'the owner is asked');
  s = act(s, 's0', { kind: 'roll' }, falls(1, 2)).state;
  s = act(s, 's0', game.getLegalMoves(s, 's0')[0], falls(3, 1)).state;
  assert.deepEqual([s.phase, s.turn], ['move', 1], 'the other isn’t, and their dice are rolled at once');
  assert.equal(mayDouble({ ...s, cube: { value: 64, owner: 1 } }, 1), false, 'it stops at 64');
});

test('no doubling once winning takes the match, and none in the Crawford game', () => {
  const at = (score: number[], cube: State['cube'], side: Side) => mayDouble({ ...setup({ length: 'to5', cube: true }), score, cube }, side);
  assert.deepEqual([at([0, 0], { value: 1, owner: null }, 0), at([4, 0], { value: 1, owner: null }, 0), at([4, 0], { value: 1, owner: null }, 1), at([1, 0], { value: 4, owner: 0 }, 0)], [true, false, true, false]);

  let s: State = { ...setup({ length: 'to3', cube: true }), turn: 0, phase: 'move', men: [men('1:1'), men('6:10 18:5')], dice: [showing(2, 1), showing(0, 0)] };
  const played: [number, string, boolean][] = [];
  const ready = () => {
    assert.deepEqual([s.phase, game.activeSeats(s)], ['between', seats]);
    s = act(s, 's1', { kind: 'next' }).state;
    assert.match(refused(s, 's1', { kind: 'next' }), /isn’t ready/);
    s = act(s, 's0', { kind: 'next' }).state;
    played.push([s.game, s.crawford, s.cube !== null]);
  };
  s = act(s, 's0', plays([1, 0])).state;
  assert.deepEqual(s.score, [2, 0]);
  ready();
  s = { ...s, turn: 1, phase: 'move', men: [men('6:14'), men('1:1')], dice: [showing(0, 0), showing(2, 1)] };
  s = act(s, 's1', plays([1, 0])).state;
  ready();
  assert.deepEqual(played, [[2, 'now', false], [3, 'over', true]], 'one game without the cube, and then it is back');
  s = { ...s, turn: 1, phase: 'move', men: [men('6:15'), men('1:1')], dice: [showing(0, 0), showing(2, 1)] };
  s = act(s, 's1', plays([1, 0])).state;
  assert.deepEqual(game.outcome(s), { winners: ['s1'], scores: { s0: 2, s1: 3 } });
});

test('turns are written as players write them', () => {
  const say = (...steps: [number, number, boolean?][]) => notation(steps.map(([from, to, hit]) => ({ from, to, hit })));
  assert.equal(say([8, 5], [6, 5]), '8/5, 6/5');
  assert.equal(say([24, 18], [18, 13]), '24/13');
  assert.equal(say([25, 20, true], [20, 18]), 'bar/20*/18');
  assert.equal(say([13, 7], [13, 7], [8, 2], [8, 2]), '13/7(2), 8/2(2)');
  assert.equal(say([4, 0], [2, 0]), '4/off, 2/off');
});

/** Set BACKGAMMON_GAMES=10000 for the long run. */
const GAMES = Number(process.env.BACKGAMMON_GAMES ?? 500);
test('games of random turns all finish, with 15 checkers a side throughout', () => {
  const rng = createRng(process.env.BACKGAMMON_SEED ?? 'random turns');
  const ended: Record<string, number> = { single: 0, gammon: 0, backgammon: 0, dropped: 0 };
  let [most, moves] = [0, 0];
  for (let g = 0; g < GAMES; g++) {
    // One in ten is a match with the cube.
    let s: State = game.setup({ seats, rng, options: g % 10 ? {} : { length: 'to3', cube: true } });
    let n = 0;
    for (; s.phase !== 'over'; n++) {
      assert.ok(n < 5000, `game ${g} is stuck`);
      const seat = game.activeSeats(s)[0];
      const legal = game.getLegalMoves(s, seat);
      assert.ok(legal.length, `game ${g}, move ${n}: nothing to play`);
      const { ok, state } = game.applyMove(s, seat, legal[rng.int(legal.length)], rng);
      assert.ok(ok);
      for (const places of state.men as Places[]) assert.equal(places.reduce((sum, at) => sum + at.length, 0), 15);
      if (state.last !== s.last) ended[state.last.how]++;
      s = state;
    }
    most = Math.max(most, n);
    moves += n;
  }
  console.log(`${moves} moves, ${most} in the longest; ended ${JSON.stringify(ended)}`);
  assert.ok(Object.values(ended).every((n) => n > 0), JSON.stringify(ended));
});
