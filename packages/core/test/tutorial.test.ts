// A tutorial on a game small enough to read: seats take turns adding 1 to 3 to a total.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { checkTutorial, hostOf, lessonOver, playInLesson, readOn, startLesson, tutorialProblem, type Game, type Json, type Tutorial } from '../src/index.ts';

type State = { seats: string[]; turn: number; total: number };
const game = {
  id: 'adder', name: 'Adder', minSeats: 2, maxSeats: 2,
  setup: ({ seats }: { seats: string[] }) => ({ seats, turn: 0, total: 0 }),
  activeSeats: (s: State) => [s.seats[s.turn]],
  getLegalMoves: (s: State, seat: string) => (seat === s.seats[s.turn] ? [1, 2, 3].map((n) => ({ kind: 'add', n, loud: false })) : []),
  applyMove: (s: State, seat: string, m: Json) => {
    const n = (m as { n: number }).n;
    if (seat !== s.seats[s.turn]) return { ok: false, error: 'It is not your turn yet.' };
    if (![1, 2, 3].includes(n)) return { ok: false, error: 'Add 1, 2 or 3.' };
    return { ok: true, state: { ...s, turn: 1 - s.turn, total: s.total + n }, events: [] };
  },
  projectView: (s: State) => ({ total: s.total }),
  computeBotMove: () => ({ kind: 'add', n: 1, loud: false }),
  handleAbandon: (s: State) => s,
  outcome: () => null,
} as unknown as Game;
const host = hostOf(game);
const add = (n: number) => ({ kind: 'add', n, loud: false });
const tutorial: Tutorial = {
  seats: 2,
  seed: 'x',
  steps: [
    { text: 'Read.' },
    { text: 'Add 2 or 3.', moves: [{ n: 2 }, { n: 3 }], instead: 'Not 1 this time.' },
    { text: 'They added 1. Add 1.', others: [{ seat: 's1', move: add(1) }], moves: [add(1)] },
    { text: 'Done.' },
  ],
};
const changed = (i: number, step: object): Tutorial => ({ ...tutorial, steps: tutorial.steps.map((s, k) => (k === i ? { ...s, ...step } : s)) });

test('a lesson goes on by reading and by the moves that count, and never by any other', async () => {
  let l = await startLesson(host, tutorial, 'v');
  assert.deepEqual(await playInLesson(host, l, add(2)), { ok: false, error: 'Read this step first, then go on.' });
  const on = async (r: ReturnType<typeof readOn>) => {
    const res = await r;
    assert.ok(res.ok, res.ok ? '' : res.error);
    l = res.lesson;
  };
  await on(readOn(host, l));
  assert.deepEqual(await readOn(host, l), { ok: false, error: 'Play the marked move to go on.' });
  assert.deepEqual(await playInLesson(host, l, add(9)), { ok: false, error: 'Add 1, 2 or 3.' }, "the rules' own reason");
  assert.deepEqual(await playInLesson(host, l, add(1)), { ok: false, error: 'Not 1 this time.' });
  await on(playInLesson(host, l, add(3), 'once'));
  assert.equal((l.rec.state as State).total, 4, 'the other seat has answered');
  const again = await playInLesson(host, l, add(3), 'once');
  assert.ok(again.ok && again.lesson.step === 2, 'a move sent twice counts once');
  await on(playInLesson(host, l, add(1)));
  assert.ok(lessonOver(l));
  assert.equal((await readOn(host, l)).ok, false);
});

test('the check follows every way through and names the step that no longer plays', async () => {
  assert.deepEqual(await checkTutorial(host, tutorial), { ok: true, steps: 4, endings: 2, problems: [] });
  const problems = async (t: Tutorial) => (await checkTutorial(host, t)).problems.join('\n');
  assert.match(await problems(changed(1, { moves: [add(9)] })), /^Step 2: none of the learner's moves is legal now.*Add 1, 2 or 3\./);
  assert.match(await problems(changed(1, { moves: [add(2), add(9)] })), /^Step 2: .*"n":9.* is never legal here/);
  assert.match(await problems(changed(2, { others: [{ seat: 's1', move: add(9) }] })), /^Step 3: s1 can't play .*Add 1, 2 or 3\./);
});

test('a file that is not a tutorial is refused with a reason', () => {
  assert.equal(tutorialProblem(tutorial), null);
  for (const [raw, why] of [
    [[], /object/], [{ ...tutorial, seats: 0 }, /"seats"/], [{ ...tutorial, you: 's2' }, /"you"/], [{ ...tutorial, seed: '' }, /"seed"/], [{ ...tutorial, steps: [] }, /"steps"/],
    [changed(0, { text: 'x'.repeat(241) }), /Step 1: "text"/], [changed(0, { point: 'x' }), /Step 1: "point"/], [changed(1, { moves: [] }), /Step 2: "moves"/],
    [changed(2, { others: [{ seat: 's0', move: 1 }] }), /Step 3: "others"/], [changed(3, { moves: [add(1)] }), /last step/],
  ] as const) assert.match(tutorialProblem(raw) ?? 'nothing', why);
});
