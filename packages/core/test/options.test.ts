import assert from 'node:assert/strict';
import { test } from 'node:test';
import { admit, changedOptions, describeOptions, describeProblem, hostOf, knownOptions, optionRuns, optionsProblem, replay, resolveOptions, startMatch, act, type Game, type GameOption, type OptionValues } from '../src/index.ts';

const options: GameOption[] = [
  { id: 'size', label: 'Board size', kind: 'range', min: 7, max: 13, step: 2, default: 11 },
  { id: 'passing', label: 'Passing', kind: 'switch', default: true },
  { id: 'moon', label: 'Moon', kind: 'choice', choices: [{ value: 'add', label: 'Others gain 26' }, { value: 'drop', label: 'You lose 26' }, { value: 'off', label: 'No bonus' }], default: 'add' },
  { id: 'crew', label: 'Small crew', kind: 'switch', default: false, seats: [5] },
];

const refusal = (given: unknown, seats = 4) => {
  const res = resolveOptions(options, given, seats);
  assert.ok(!res.ok, JSON.stringify(given));
  return res.error;
};

test('defaults fill whatever a table did not say, and a game with no options takes none', () => {
  const defaults = { size: 11, passing: true, moon: 'add', crew: false };
  for (const given of [undefined, null, {}]) assert.deepEqual(resolveOptions(options, given, 4), { ok: true, values: defaults });
  assert.deepEqual(resolveOptions(options, { size: 7, crew: false }, 4), { ok: true, values: { ...defaults, size: 7 } });
  assert.deepEqual(resolveOptions([], undefined, 4), { ok: true, values: {} });
  assert.deepEqual(resolveOptions([], { size: 7 }, 4), { ok: false, error: 'This game has no option called "size".' });
});

test('an unknown, badly typed or out-of-range option is refused with a sentence that names it', () => {
  assert.equal(refusal({ sise: 9 }), 'This game has no option called "sise".');
  assert.equal(refusal(JSON.parse('{"__proto__": 1}')), 'This game has no option called "__proto__".');
  assert.equal(refusal({ constructor: 1 }), 'This game has no option called "constructor".');
  for (const size of [99, 5, 8, 7.5, '11', null, [11]]) assert.match(refusal({ size }), /^Board size \(size\) must be a whole number from 7 to 13 in steps of 2, not /);
  assert.equal(refusal({ passing: 'yes' }), 'Passing (passing) must be true or false, not "yes".');
  assert.equal(refusal({ moon: 'up' }), 'Moon (moon) must be add, drop or off, not "up".');
  assert.equal(refusal({ crew: true }), 'Small crew (crew) can only be changed with 5 players, not 4.');
  assert.ok(resolveOptions(options, { crew: true }, 5).ok);
  assert.match(refusal([1]), /names and values/);
  assert.ok(refusal({ size: 'x'.repeat(5000) }).length < 200, 'a refusal never repeats a long value back');
});

test('only what differs from the defaults is said, in the words a player chose from', () => {
  const values = { size: 13, passing: false, moon: 'add', crew: false };
  assert.deepEqual(changedOptions(options, values), [
    { id: 'size', label: 'Board size', value: 13, text: '13' },
    { id: 'passing', label: 'Passing', value: false, text: 'Off' },
  ]);
  assert.equal(describeOptions(options, values), 'Board size 13, Passing Off');
  assert.deepEqual(changedOptions([{ ...options[1], id: 'constructor' } as GameOption], {}), [], 'a name every object inherits is not a choice');
  for (const nothing of [null, undefined, {}]) assert.deepEqual(changedOptions(options, nothing), []);
  assert.deepEqual(changedOptions(null, values), []);
});

test('a badly declared option is refused before anyone can publish it', () => {
  const problem = (o: unknown) => optionsProblem([o], 2, 5);
  assert.equal(optionsProblem(options, 2, 5), null);
  assert.equal(optionsProblem(undefined, 2, 5), null);
  assert.match(optionsProblem('size', 2, 5)!, /must be a list/);
  assert.match(problem({ id: 'Bad id' })!, /"Bad id"/);
  assert.match(problem({ id: 'a', kind: 'switch', default: true })!, /"a" needs a "label"/);
  assert.match(problem({ id: 'a', label: 'A', kind: 'dial', default: 1 })!, /kind "dial"/);
  assert.match(problem({ id: 'a', label: 'A', kind: 'range', min: 1, max: 4, step: 2, default: 1 })!, /never reaches/);
  assert.match(problem({ id: 'a', label: 'A', kind: 'range', min: 1, max: 1000, default: 1 })!, /more than 50/);
  assert.match(problem({ id: 'a', label: 'A', kind: 'range', min: 1, max: 4, default: 9 })!, /default 9/);
  assert.match(problem({ id: 'a', label: 'A', kind: 'choice', choices: [{ value: 'x', label: 'X' }], default: 'x' })!, /2 to 8/);
  assert.match(problem({ id: 'a', label: 'A', kind: 'switch', default: true, seats: [6] })!, /outside the game's 2 to 5/);
  assert.match(problem({ id: 'a', label: 'A', kind: 'switch', default: true, seats: Array(300_000).fill(5) })!, /"a" lists a number of "seats" twice/);
  assert.match(optionsProblem([options[1], options[1]], 2, 5)!, /declared twice/);
});

test('what a host keeps of an option is only what the Kit knows', () => {
  assert.deepEqual(knownOptions(options), options);
  const extra = options.map((o) => ({ ...o, later: 'x', ...('choices' in o ? { choices: o.choices.map((c) => ({ ...c, later: 'x' })) } : {}) }));
  assert.deepEqual(knownOptions(extra as GameOption[]), options);
});

test('a long range is played at its default and its two ends', () => {
  const played = (max: number) => new Set(optionRuns({ minSeats: 2, maxSeats: 2, options: [{ id: 'n', label: 'N', kind: 'range', min: 1, max, default: 3 }] }).runs.map((r) => r.options!.n));
  assert.deepEqual([...played(8)].sort(), [1, 2, 3, 4, 5, 6, 7, 8]);
  assert.deepEqual([...played(9)], [3, 1, 9]);
});

test('the setups to test hold every pair, each at the largest seat count that allows it, and far fewer than every combination', () => {
  const { runs, singles } = optionRuns({ minSeats: 4, maxSeats: 6, options });
  assert.equal(runs[0].changes, undefined, 'the game as it comes is played first');
  assert.deepEqual(runs[1], runs[0], 'and twice, as before options');
  const values: OptionValues[] = [];
  for (const run of runs) {
    const res = resolveOptions(options, run.options, run.seats);
    assert.ok(res.ok, JSON.stringify(run));
    values.push(res.values);
    if (run.options!.crew) assert.equal(run.seats, 5);
  }
  const play: Record<string, unknown[]> = { size: [7, 9, 11, 13], passing: [true, false], moon: ['add', 'drop', 'off'], crew: [true, false] };
  const ids = Object.keys(play);
  for (const a of ids) for (const b of ids) if (a !== b) for (const v of play[a]) for (const w of play[b]) assert.ok(values.some((x) => x[a] === v && x[b] === w), `${a}=${v} with ${b}=${w}`);
  for (const a of ids) for (const v of play[a]) assert.ok(values.slice(0, singles).some((x) => x[a] === v), `${a}=${v} among the first ${singles}`);
  assert.ok(runs.length <= 18, `${runs.length} setups for 48 combinations`);
  assert.deepEqual(optionRuns({ minSeats: 2, maxSeats: 4 }), { runs: [{ seats: 4 }, { seats: 4 }], singles: 2 });
});

test('an option that needs more seats than are played keeps its default, and the runs still end', () => {
  const crew: GameOption = { id: 'crew', label: 'Crew', kind: 'switch', default: true };
  const big: GameOption = { id: 'big', label: 'Big', kind: 'switch', default: false, seats: [7, 8] };
  assert.deepEqual(optionRuns({ minSeats: 5, maxSeats: 5, options: [crew, big] }).runs.map((r) => r.options), [
    { crew: true, big: false }, { crew: true, big: false }, { crew: false, big: false },
  ]);
  assert.equal(optionRuns({ minSeats: 5, maxSeats: 5, options: [big] }).runs.length, 2);
});

/** Ends after one move. Leaks its secret only when both options are changed together. */
const pairLeak: Game = {
  id: 'pair-leak', name: 'Pair Leak', minSeats: 2, maxSeats: 3,
  options: [{ id: 'a', label: 'A', kind: 'switch', default: false }, { id: 'b', label: 'B', kind: 'switch', default: false, seats: [2] }],
  setup: ({ options, seats }) => ({ options: options!, seats: seats.length, done: false, secret: 'the-secret' }),
  activeSeats: (s: any) => (s.done ? [] : ['s0']),
  getLegalMoves: (s: any, seat) => (!s.done && seat === 's0' ? ['go'] : []),
  applyMove: (s: any) => ({ ok: true, state: { ...s, done: true }, events: [] }),
  projectView: (s: any) => (s.options.a && s.options.b ? s.secret : s.seats),
  computeBotMove: () => 'go',
  handleAbandon: (s) => s,
  outcome: (s: any) => (s.done ? { winners: ['s0'] } : null),
  secretsFor: () => ['the-secret'],
};

test('setup always gets every option, checked by the rules themselves, and a replay is set up the same way', async () => {
  const host = hostOf(pairLeak);
  assert.deepEqual((await host.setup(['s0', 's1'], 'x') as any).options, { a: false, b: false }, 'a table that never heard of options');
  await assert.rejects(host.setup(['s0', 's1', 's2'], 'x', { b: true }), /B \(b\) can only be changed with 2 players, not 3/);
  const rec = await startMatch(host, { version: 'v', seats: ['s0', 's1'], bots: [], seed: 'x', options: { a: true, b: false } });
  const moved = await act(host, rec, 's0', { kind: 'move', move: 'go' });
  assert.ok(moved.ok);
  assert.deepEqual((await replay(host, rec, moved.rec.log)).state, moved.rec.state);
});

test('a leak that needs two options together is found, says which, and its seed plays it again', async () => {
  const { runs, singles } = optionRuns(pairLeak);
  const all = await admit(hostOf(pairLeak), [], { matches: runs.length, runs });
  const leak = all.problems.find((p) => p.kind === 'leak');
  assert.ok(leak);
  assert.equal(leak.setup, '2 seats, A On, B On');
  assert.match(describeProblem(leak), /^seed \d+, move 0, with 2 seats, A On, B On: "the-secret" reached/);
  assert.ok((await admit(hostOf(pairLeak), [], { matches: 1, first: leak.seed, runs })).problems.some((p) => p.message === leak.message));
  assert.ok(singles <= runs.length);
});
