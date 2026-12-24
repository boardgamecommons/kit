// A question put to several seats when who can answer it is a secret (Game.asking): what each seat and a watcher are told.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { act, admit, frameFor, hostOf, logFor, playBots, replay, startMatch, stateHash, type Frame, type Game, type GameEvent, type Json, type MatchRecord } from '../src/index.ts';
import { createRoomReplay } from '../src/room.ts';

type State = { seats: string[]; turn: number; asked: string[]; said: { [seat: string]: string }; can: string[]; left: number };
/** Whoever has the turn puts a tile down. Those in `can`, which is a secret, may take it, and the first of them to want it has it. */
const game: Game<State, string> = {
  id: 'asking',
  name: 'Asking fixture',
  minSeats: 4,
  maxSeats: 4,
  setup: ({ seats, rng }) => ({ seats: [...seats], turn: 0, asked: [], said: {}, can: rng.shuffle(seats.slice(1)).slice(0, 2).sort(), left: 6 }),
  activeSeats: (s) => (s.left === 0 ? [] : s.asked.length ? s.asked.filter((x) => !(x in s.said)) : [s.seats[s.turn]]),
  asking: (s) => (s.asked.length ? s.seats.filter((_, i) => i !== s.turn) : []),
  getLegalMoves: (s, seat) => (!game.activeSeats(s).includes(seat) ? [] : s.asked.length ? ['take', 'pass'] : ['put']),
  applyMove(s, seat, move, rng) {
    if (move === 'put') return { ok: true, reveal: true, state: { ...s, asked: s.can }, events: [{ type: 'put', seat }] };
    const said = { ...s.said, [seat]: move };
    if (Object.keys(said).length < s.asked.length) return { ok: true, reveal: true, state: { ...s, said }, events: [] };
    const taker = s.asked.find((x) => said[x] === 'take');
    const next = taker ?? s.seats[(s.turn + 1) % 4];
    const turn = s.seats.indexOf(next);
    return { ok: true, reveal: true, state: { ...s, turn, asked: [], said: {}, can: rng.shuffle(s.seats.filter((x) => x !== next)).slice(0, 2).sort(), left: s.left - 1 }, events: taker ? [{ type: 'took', seat: taker }] : [] };
  },
  projectView: (s, seat) => ({ turn: s.turn, open: s.asked.length > 0, left: s.left, answered: seat !== null && seat in s.said }),
  computeBotMove: (s, seat, rng) => { const l = game.getLegalMoves(s, seat); return l[rng.int(l.length)]; },
  handleAbandon: (s) => s,
  outcome: (s) => (s.left ? null : { winners: [s.seats[s.turn]] }),
};
const seats = ['s0', 's1', 's2', 's3'];
const viewers = [...seats, null];
const host = hostOf(game as unknown as Game);
const start = () => startMatch(host, { version: 'asking@1.0.0+t', seats, bots: [], seed: 'asking' });
async function move(rec: MatchRecord, seat: string, what: string, extra: GameEvent[] = []): Promise<MatchRecord> {
  const res = await act(host, rec, seat, { kind: 'move', move: what }, extra);
  assert.ok(res.ok, res.ok ? '' : res.error);
  return res.rec;
}
const framesOf = async (rec: MatchRecord) => new Map(await Promise.all(viewers.map(async (v) => [v, await frameFor(host, rec, v)] as const)));
const can = (rec: MatchRecord) => (rec.state as unknown as State).can;

test('everyone is told that all three are asked, and each learns only whether it must answer itself', async () => {
  const rec = await move(await start(), 's0', 'put');
  const [one, two] = can(rec);
  const none = ['s1', 's2', 's3'].find((s) => !can(rec).includes(s))!;
  const frames = await framesOf(rec);
  for (const v of [null, 's0', one, two]) assert.deepEqual(frames.get(v)!.activeSeats, ['s1', 's2', 's3'], `${v}`);
  assert.deepEqual(frames.get(none)!.activeSeats, can(rec), 'the seat with nothing to say knows that it has not');
  assert.ok([...frames.values()].every((f) => f.asking === true));
  assert.equal((await act(host, rec, none, { kind: 'move', move: 'pass' })).ok, false);
});

test('an answer tells the others nothing, not even whose it was, and its own player that it arrived', async () => {
  const put = await move(await start(), 's0', 'put');
  const [one, two] = can(put);
  const [a, b] = [await framesOf(await move(put, one, 'pass')), await framesOf(await move(put, two, 'pass'))];
  for (const v of viewers.filter((x) => x !== one && x !== two)) {
    assert.deepEqual(a.get(v), b.get(v), `${v} can tell who answered`);
    assert.deepEqual(a.get(v)!.log.at(-1), { seq: 2, seat: '', events: [] });
    assert.deepEqual(a.get(v)!.activeSeats, (await framesOf(put)).get(v)!.activeSeats, 'and is told as many are to answer as before');
  }
  // The seat still to answer sees the same as before too.
  assert.deepEqual(a.get(two)!.activeSeats, ['s1', 's2', 's3']);
  assert.deepEqual(a.get(two)!.log.at(-1), { seq: 2, seat: '', events: [] });
  const own = a.get(one)!;
  assert.deepEqual(own.log.at(-1), { seq: 2, seat: '', events: [], mine: true });
  assert.ok(!own.activeSeats.includes(one));
});

test('what comes of it is put down to the seat it names, whoever answered last', async () => {
  const put = await move(await start(), 's0', 'put');
  const [one, two] = can(put);
  const ends = await Promise.all([[one, two], [two, one]].map(async ([first, last]) => {
    const rec = await move(await move(put, first, first === one ? 'take' : 'pass'), last, last === one ? 'take' : 'pass');
    assert.equal(rec.log.at(-1)!.seat, last, 'the room itself still knows');
    return framesOf(rec);
  }));
  for (const v of [null, 's0']) {
    const [x, y] = ends.map((f) => f.get(v)!.log);
    assert.deepEqual(x, y);
    assert.deepEqual(x.at(-1), { seq: 3, seat: one, events: [{ type: 'took', seat: one }] });
  }
  assert.ok(!('asking' in ends[0].get(null)!), 'the question is closed');
});

test('a time-out in an answer is told to its own player alone', async () => {
  const put = await move(await start(), 's0', 'put');
  const [one, two] = can(put);
  const timeout = (seat: string) => [{ type: 'turn-timeout', seat, summary: 'timed out' }];
  const rec = await move(await move(put, one, 'pass'), two, 'take', timeout(two));
  const frames = await framesOf(rec);
  for (const [v, f] of frames) assert.equal(JSON.stringify(f).includes('timed out'), v === two, `${v}`);
  assert.equal(frames.get(two)!.log.at(-1)!.seat, two);
  // On an ordinary turn everyone is told.
  const plain = await move(await start(), 's0', 'put', timeout('s0'));
  assert.ok(JSON.stringify(await frameFor(host, plain, null)).includes('timed out'));
});

test('bots answer, the match replays to the same end, and the replay keeps who answered to itself', async () => {
  const end = await playBots(host, { ...(await start()), bots: seats });
  assert.ok((await host.status(end.state)).outcome);
  assert.equal((await replay(host, end, end.log)).hash, stateHash(end.state));
  const room = createRoomReplay(end);
  for (let i = 1; i <= room.totalMoves; i++) {
    const { frame } = await room.frameAt(host, i, null);
    assert.equal(frame.log.length, i, 'every move keeps its place, so a replay can count by it');
    const e = end.log[i - 1];
    if (e.asked) assert.equal(frame.log[i - 1].seat, String(e.events[0]?.seat ?? ''));
  }
  assert.deepEqual(logFor(end.log, null), (await frameFor(host, end, null)).log);
  assert.deepEqual((await admit(host, seats)).problems, []);
});

test('a game may not leave a seat that must answer out of those asked, and one that never asks has the frames it always had', async () => {
  const put = await move(await start(), 's0', 'put');
  const short = hostOf({ ...game, asking: () => ['s0'] } as unknown as Game);
  await assert.rejects(frameFor(short, put, null), /leaves out s\d/);
  const { asking: _, ...plain } = game;
  const frame: Frame = await frameFor(hostOf(plain as unknown as Game), put, null);
  assert.ok(!('asking' in frame));
  assert.deepEqual(frame.activeSeats, can(put) as Json[]);
});
