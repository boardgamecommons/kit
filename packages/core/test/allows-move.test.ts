// Moves a game takes without listing them (Game.allowsMove): who is asked, about what, and with what it may know.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fixture, { type State } from '../../../checks/fixtures/thrower/src/index.ts';
import { act, admit, checkTutorial, playInLesson, startLesson, callGame, frameFor, hostOf, replay, startMatch, stateHash, type Game, type Json, type SeatId } from '../src/index.ts';

const asked: { view: Json; seat: SeatId; move: Json }[] = [];
/** The fixture, writing down what it is asked. */
const thrower: Game<State, any, Json> = {
  ...fixture,
  allowsMove(view, seat, move) {
    asked.push({ view, seat, move });
    return fixture.allowsMove!(view, seat, move);
  },
};
const as = (game: object) => game as unknown as Game;
const apply = (game: object, move: unknown, seat = 's0', state: State = { seats: ['s0', 's1'], turn: 0, at: 0, secret: 'secret-7' }) =>
  callGame(as(game), 'apply', { state, seat, move, rngSeed: 'x' }) as { ok: boolean; legal: boolean; error?: string };
const seats = ['s0', 's1'];

test('a listed move is never asked about, and a game without the function refuses what it always has', () => {
  asked.length = 0;
  assert.equal(apply(thrower, { far: 2, kind: 'throw' }).ok, true);
  assert.equal(asked.length, 0);
  const { allowsMove: _, ...without } = thrower;
  assert.deepEqual(apply(without, { kind: 'throw', far: 500 }), { ok: false, legal: false, error: 'That move is not one of your legal moves right now.' });
  assert.deepEqual(apply(without, { kind: 'throw' }), { ok: false, legal: false, error: 'Throw from 0 to 1,000,000.' });
});

test('an unlisted move is taken when the game allows it, and otherwise refused with its own reason', () => {
  assert.deepEqual([apply(thrower, { kind: 'throw', far: 500 }).ok, apply(thrower, { kind: 'throw', far: 500 }).legal], [true, true]);
  assert.deepEqual(apply(thrower, { kind: 'throw', far: 'far' }), { ok: false, legal: false, error: 'Throw from 0 to 1,000,000.' });
  assert.equal(apply(thrower, { kind: 'throw', far: 2e6 }).ok, false);
  assert.equal(apply(thrower, { kind: 'throw', far: 500, note: 'hello' }).ok, false, 'a field it does not know');
});

test('the game is asked with what the seat sees, and only while the seat is active', () => {
  asked.length = 0;
  apply(thrower, { kind: 'throw', far: 500 });
  assert.deepEqual(asked, [{ view: { turn: 0, at: 0 }, seat: 's0', move: { kind: 'throw', far: 500 } }]);
  asked.length = 0;
  assert.equal(apply(thrower, { kind: 'throw', far: 500 }, 's1').ok, false);
  assert.equal(asked.length, 0);
});

test('only small, plain JSON reaches the game', () => {
  const deep = (n: number): Json => (n ? [deep(n - 1)] : 0);
  const big: Record<string, unknown> = {
    'a long text': { kind: 'x'.repeat(201) },
    'a long name': { ['x'.repeat(201)]: 1 },
    'many values': Array(64).fill(0),
    'many fields': Object.fromEntries(Array.from({ length: 64 }, (_, i) => [i, 0])),
    'deep nesting': deep(100),
    'not a number': { far: NaN },
    'no value': { far: undefined },
    'a date': new Date(0),
    'a prototype': JSON.parse('{"__proto__": {"far": 1}}'),
    nothing: undefined,
  };
  const easy = { ...thrower, applyMove: (s: State) => ({ ok: true, state: s, events: [] }), allowsMove: (...a: [Json, SeatId, Json]) => (asked.push({ view: a[0], seat: a[1], move: a[2] }), true) };
  for (const [name, move] of Object.entries(big)) {
    asked.length = 0;
    assert.equal(apply(easy, move).legal, false, name);
    assert.equal(asked.length, 0, name);
  }
  for (const move of [null, 'word', 3, [1, [2]], { a: { b: [true, null] } }]) assert.equal(apply(easy, move).legal, true, JSON.stringify(move));
});

test('only true allows, and a throw is a refusal', () => {
  for (const answer of [1, 'yes', {}, null, undefined, false]) assert.equal(apply({ ...thrower, allowsMove: () => answer }, { kind: 'throw', far: 9 }).ok, false, String(answer));
  assert.equal(apply({ ...thrower, allowsMove: () => { throw new Error('oops'); } }, { kind: 'throw', far: 9 }).ok, false);
});

test('players, bots, undo and replay all take unlisted moves', async () => {
  const host = hostOf(as(thrower));
  const init = { version: 'thrower@0.0.0+t', seats, bots: [] as string[], seed: 'b'.repeat(64) };
  let rec = await startMatch(host, init);
  const play = async (seat: string, move: Json) => {
    const res = await act(host, rec, seat, { kind: 'move', move });
    assert.ok(res.ok, JSON.stringify(res));
    rec = res.rec;
  };
  await play('s0', { kind: 'throw', far: 123_456 });
  assert.equal((await frameFor(host, rec, 's0')).canUndo, true);
  const undone = await act(host, rec, 's0', { kind: 'undo' });
  assert.ok(undone.ok);
  rec = undone.rec;
  await play('s0', { kind: 'throw', far: 5 });
  await play('s1', await host.bot(rec.state, 's1', 'x'));
  assert.equal((rec.state as State).at, 782);
  assert.equal((await replay(host, init, rec.log)).hash, stateHash(rec.state));
  assert.equal((await act(host, rec, 's1', { kind: 'move', move: { kind: 'throw', far: 5 } })).ok, false, 'out of turn');
});

test('admission plays from the listed moves, and refuses a game that lists none', async () => {
  assert.deepEqual((await admit(hostOf(as(thrower)), seats)).problems, []);
  const { problems } = await admit(hostOf(as({ ...thrower, getLegalMoves: () => [] })), seats, { matches: 1 });
  assert.match(problems[0].message, /no active seat has a legal move/);
});

test('a move the rules allowed and then could not play fails in fixed words, whatever they say', () => {
  const says = { ok: false as const, error: 'hidden: secret-7' };
  const throws = () => { throw new Error('hidden: secret-7'); };
  for (const applyMove of [() => says, throws]) assert.throws(() => apply({ ...thrower, applyMove }, { kind: 'throw', far: 500 }), { message: "The game's rules allowed this move and then could not play it." });
  // A listed move keeps the behaviour it has always had.
  assert.deepEqual(apply({ ...thrower, applyMove: () => says }, { kind: 'throw', far: 1 }), { ...says, legal: true });
});

test('what the game does to the view and move it is asked about changes nothing', () => {
  const rude = { ...fixture, projectView: (s: State) => s, allowsMove: (view: any, _: SeatId, move: any) => ((view.at = 9e9), (move.far = 9), true) };
  assert.equal((apply(rude, { kind: 'throw', far: 500 }) as unknown as { state: State }).state.at, 500);
});

test("admission plays the bots' unlisted moves, and refuses a game that takes unknown fields", async () => {
  const blurts = { ...fixture, applyMove: (s: State, seat: SeatId, m: any, rng: any) => { const r = fixture.applyMove(s, seat, m, rng); return r.ok && m.far > 2 ? { ...r, events: [{ type: 'thrown', note: s.secret }] } : r; } };
  assert.match((await admit(hostOf(as(blurts)), seats, { matches: 1 })).problems[0].message, /secret-/);
  const loose = { ...fixture, allowsMove: (_v: Json, _s: SeatId, m: any) => Number.isInteger(m.far), applyMove: (s: State, _s: SeatId, m: any) => ({ ok: true, state: { ...s, turn: s.turn + 1, at: s.at + m.far }, events: [] }) };
  assert.match((await admit(hostOf(as(loose)), seats, { matches: 1 })).problems[0].message, /refuse unknown fields/);
});

test('a lesson can ask for an unlisted move, and never leads into a dead end', async () => {
  // Past 1000 nobody may throw but by 1 or 2, and past 5000 not at all: there the next step can't be played.
  const allowsMove = (v: any, s: SeatId, m: Json) => v.at <= 1000 && fixture.allowsMove!(v, s, m);
  const fussy = { ...fixture, allowsMove, getLegalMoves: (s: State, seat: SeatId) => (s.at > 5000 ? [] : fixture.getLegalMoves(s, seat)) };
  const host = hostOf(as(fussy));
  const lesson = {
    seats: 2, seed: 'x', steps: [
      { text: 'Throw.', moves: [{ kind: 'throw' }], instead: 'Not so far.' },
      { others: [{ seat: 's1', move: { kind: 'throw', far: 1 } }], text: 'Now exactly 500.', moves: [{ kind: 'throw', far: 500 }] },
      { text: 'Done.' },
    ],
  };
  assert.deepEqual((await checkTutorial(host, lesson)).problems, []);
  const l = await startLesson(host, lesson, 'x');
  const far = (n: number) => playInLesson(host, l, { kind: 'throw', far: n });
  assert.deepEqual(await far(9000), { ok: false, error: 'Not so far.' }, "the other seat's move could not be played");
  assert.deepEqual(await far(1000), { ok: false, error: 'Not so far.' }, 'the next step could not be played');
  const on = await far(900);
  assert.ok(on.ok);
  assert.ok((await playInLesson(host, on.lesson, { kind: 'throw', far: 500 })).ok);
});

test('a -0 in an unlisted move is a 0 for the rules and the log, so a replay ends the same', async () => {
  // Rules that can tell the two apart: 1 / -0 is less than nothing.
  const signed = { ...fixture, applyMove: (s: State, _: SeatId, m: any) => ({ ok: true, state: { ...s, turn: s.turn + 1, at: s.at + (1 / m.far < 0 ? 100 : 1) }, events: [] }) };
  const host = hostOf(as(signed));
  const init = { version: 'thrower@0.0.0+t', seats, bots: [] as string[], seed: 'c'.repeat(64) };
  const res = await act(host, await startMatch(host, init), 's0', { kind: 'move', move: { kind: 'throw', far: -0 } });
  assert.ok(res.ok);
  assert.ok(Object.is((res.rec.log[0].move as { far: number }).far, 0));
  assert.equal((res.rec.state as State).at, 1);
  assert.equal((await replay(host, init, JSON.parse(JSON.stringify(res.rec.log)))).hash, stateHash(res.rec.state));
});
