// A question put to several seats when who can answer it is a secret (Game.asking): what each seat and a watcher are told.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { act, admit, answerForced, frameFor, hostOf, logFor, playBots, playBotsWithStatus, playersDue, replay, startMatch, stateHash, type Frame, type Game, type GameEvent, type Json, type MatchRecord } from '../src/index.ts';
import { createRoomReplay } from '../src/room.ts';

type State = { seats: string[]; turn: number; open: boolean; said: { [seat: string]: string }; can: string[]; left: number };
/** Whoever has the turn puts a tile down, and the others are asked. Those in `can`, which is a secret, may take it, and the first of them to want
 * it has it. The rest may only pass. */
const game: Game<State, string> = {
  id: 'asking',
  name: 'Asking fixture',
  minSeats: 4,
  maxSeats: 4,
  setup: ({ seats, rng }) => ({ seats: [...seats], turn: 0, open: false, said: {}, can: rng.shuffle(seats.slice(1)).slice(0, 2).sort(), left: 6 }),
  activeSeats: (s) => (s.left === 0 ? [] : s.open ? s.seats.filter((x, i) => i !== s.turn && !(x in s.said)) : [s.seats[s.turn]]),
  asking: (s) => s.open,
  getLegalMoves: (s, seat) => (!game.activeSeats(s).includes(seat) ? [] : !s.open ? ['put'] : s.can.includes(seat) ? ['take', 'pass'] : ['pass']),
  applyMove(s, seat, move, rng) {
    if (move === 'put') return { ok: true, reveal: true, state: { ...s, open: true, said: {} }, events: [{ type: 'put', seat }] };
    const said = { ...s.said, [seat]: move };
    if (Object.keys(said).length < 3) return { ok: true, reveal: true, state: { ...s, said }, events: [] };
    const taker = s.seats.find((x) => said[x] === 'take');
    const next = taker ?? s.seats[(s.turn + 1) % 4];
    const can = s.can.length ? rng.shuffle(s.seats.filter((x) => x !== next)).slice(0, 2).sort() : [];
    return { ok: true, reveal: true, state: { ...s, turn: s.seats.indexOf(next), open: false, said: {}, can, left: s.left - 1 }, events: taker ? [{ type: 'took', seat: taker }] : [] };
  },
  projectView: (s) => ({ turn: s.turn, open: s.open, left: s.left }),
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

const put = async () => move(await start(), 's0', 'put');
/** The one who can only pass. */
const none = (rec: MatchRecord) => ['s1', 's2', 's3'].find((s) => !can(rec).includes(s))!;
const all = await put();
const [one, two] = can(all);

test('everyone is told that all three are asked, and each learns only whether it has a choice', async () => {
  const frames = await framesOf(all);
  for (const v of [null, 's0', one, two]) assert.deepEqual(frames.get(v)!.activeSeats, ['s1', 's2', 's3'], `${v}`);
  assert.deepEqual([frames.get(none(all))!.activeSeats, frames.get(none(all))!.legalMoves], [can(all), []], 'the seat with no choice is not asked to press anything');
  assert.deepEqual(frames.get(one)!.legalMoves, ['take', 'pass']);
  assert.ok([...frames.values()].every((f) => f.asking === true && !f.canUndo));
  assert.ok(![...frames.values()].some((f) => JSON.stringify(f).includes('choosing')));
  assert.deepEqual(playersDue(all, await host.status(all.state)), can(all));
});

test('an answer changes nothing for anybody but its own player', async () => {
  const before = await framesOf(all);
  const rec = await move(all, one, 'take', [{ type: 'turn-timeout', seat: one }]);
  assert.deepEqual([rec.seq, rec.log], [all.seq, all.log]);
  const after = await framesOf(rec);
  for (const v of viewers.filter((x) => x !== one)) assert.deepEqual(after.get(v), before.get(v), `${v} can tell`);
  const own = after.get(one)!;
  assert.deepEqual([own.answered, own.activeSeats, own.legalMoves], [true, ['s1', 's2', 's3'].filter((s) => s !== one), []]);
  assert.equal((await act(host, rec, one, { kind: 'move', move: 'pass' })).ok, false, 'an answer stands');
  assert.equal((await act(host, all, 's0', { kind: 'undo' })).ok, false);
});

test('the answers go into the log together, whoever was last, and say only what came of them', async () => {
  const say = { [one]: 'pass', [two]: 'take', [none(all)]: 'pass' };
  const ends = await Promise.all([[one, two, none(all)], [none(all), two, one]].map(async (order) => {
    let rec = all;
    for (const s of order) rec = await move(rec, s, say[s]);
    return rec;
  }));
  assert.deepEqual(ends[0], ends[1], 'not even the room can tell the order');
  const frames = await framesOf(ends[0]);
  for (const v of viewers) {
    const f = frames.get(v)!;
    assert.deepEqual(f.log.at(-1), { seq: 2, seat: two, events: [{ type: 'took', seat: two }], ...(v === 's0' || v === null ? {} : { mine: true }) });
    assert.ok(!f.asking && !f.answered);
  }
  assert.ok(!ends[0].held);
  let quiet = all;
  for (const s of ['s1', 's2', 's3']) quiet = await move(quiet, s, 'pass');
  assert.deepEqual((await frameFor(host, quiet, null)).log.at(-1), { seq: 2, seat: '', events: [] });
});

test('a time-out in an answer is told to its own player alone', async () => {
  let rec = await move(all, two, 'pass', [{ type: 'turn-timeout', seat: two, summary: 'timed out' }]);
  for (const s of [one, none(all)]) rec = await move(rec, s, 'pass');
  for (const [v, f] of await framesOf(rec)) assert.equal(JSON.stringify(f).includes('timed out'), v === two, `${v}`);
  // On an ordinary turn everyone is told.
  const plain = await move(await start(), 's0', 'put', [{ type: 'turn-timeout', seat: 's0', summary: 'timed out' }]);
  assert.ok(JSON.stringify(await frameFor(host, plain, null)).includes('timed out'));
});

test('a question that only bots could answer is closed as one that nobody could, and bots wait for every player with a choice', async () => {
  const shy = hostOf({ ...game, computeBotMove: (s: State) => (s.open ? 'pass' : 'put') } as unknown as Game);
  const settle = async (can: string[]) => {
    const rec = { ...all, bots: ['s1', 's2'], state: { ...(all.state as object), can } as Json };
    return answerForced(shy, rec, await shy.status(rec.state));
  };
  const [nobody, bot, both] = [await settle([]), await settle(['s2']), await settle(['s1', 's2'])];
  assert.equal(nobody.seq, 2);
  assert.deepEqual(await framesOf(bot), await framesOf(nobody));
  assert.deepEqual(await framesOf(both), await framesOf(nobody));
  const waits = await settle(['s1', 's3']);
  assert.deepEqual([waits.seq, waits.held], [1, undefined], 'no bot has said anything yet');
  const done = await playBotsWithStatus(shy, await move(waits, 's3', 'pass'));
  assert.equal(done.rec.log[1].kind, 'answers');
});

test('a held question stays open with every answer in, and goes on without a player who left', async () => {
  const left = await act(host, { ...all, hold: true }, two, { kind: 'abandon' });
  assert.ok(left.ok);
  const answered = await move(left.rec, one, 'pass');
  const waits = await playBotsWithStatus(host, answered);
  assert.equal(waits.rec, answered);
  const { hold: _, ...open } = answered;
  const done = await playBotsWithStatus(host, open);
  assert.equal(done.rec.log[2].kind, 'answers');
  assert.equal((await replay(host, done.rec, done.rec.log)).hash, stateHash(done.rec.state));
});

test('bots answer, the match replays to the same end, and its frames tell a watcher no more than they did', async () => {
  const end = await playBots(host, { ...(await start()), bots: seats });
  assert.ok((await host.status(end.state)).outcome);
  assert.equal((await replay(host, end, end.log)).hash, stateHash(end.state));
  const room = createRoomReplay(end, undefined, { checkpointInterval: 3 });
  assert.equal(room.totalMoves, 12, 'one entry for each tile and one for its answers');
  for (let i = 1; i < room.totalMoves; i++) {
    const { frame } = await room.frameAt(host, i, null);
    assert.equal(frame.log.length, i);
    if (end.log[i - 1].kind === 'answers') assert.equal(frame.log[i - 1].seat, String(end.log[i - 1].events[0]?.seat ?? ''));
  }
  assert.deepEqual(logFor(end.log, null), (await frameFor(host, end, null)).log);
  assert.deepEqual((await admit(host, seats)).problems, []);
});

test('an answer sent twice counts once, before and after the question closes', async () => {
  const twice = async (rec: MatchRecord) => act(host, rec, one, { kind: 'move', move: 'take', clientMoveId: 'mine' });
  const first = await twice(all);
  assert.ok(first.ok && !first.duplicate);
  const again = await twice(first.rec);
  assert.ok(again.ok && again.duplicate);
  let rec = first.rec;
  for (const s of [two, none(all)]) rec = await move(rec, s, 'pass');
  const late = await twice(rec);
  assert.ok(late.ok && late.duplicate);
});

test('a question needs a legal move for everyone asked, nothing may come of it early, and a game that never asks has the frames it always had', async () => {
  const mute = hostOf({ ...game, getLegalMoves: (s: State, seat: string) => (seat === 's2' ? [] : game.getLegalMoves(s, seat)) } as unknown as Game);
  await assert.rejects(frameFor(mute, all, null), /s2 has none/);
  const loud = hostOf({ ...game, applyMove: (s: State, seat: string, m: string, rng: any) => ({ ...game.applyMove(s, seat, m, rng), events: [{ type: 'said', seat }] }) } as unknown as Game);
  let rec = all;
  for (const s of ['s1', 's2']) { const r = await act(loud, rec, s, { kind: 'move', move: 'pass' }); assert.ok(r.ok); rec = r.rec; }
  await assert.rejects(act(loud, rec, 's3', { kind: 'move', move: 'pass' }), /wait for every answer/);
  const { asking: _, ...plain } = game;
  const frame: Frame = await frameFor(hostOf(plain as unknown as Game), all, null);
  assert.ok(!('asking' in frame));
  assert.deepEqual(frame.activeSeats, ['s1', 's2', 's3']);
});
