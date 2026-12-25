// A question whose answerers are a secret (Game.asking), in the room's own Worker. Each test plays the same evening twice, and the two differ only in who
// had a choice to make. Whatever reached the others must be the same, message for message, and at about the same moment.
import { after, test } from 'node:test';
import assert from 'node:assert/strict';
import { build } from 'esbuild';
import { Miniflare, Response as MfResponse } from 'miniflare';
import { callGame, type Frame, type Game } from '@boardgamecommons/core';
import { bundleWorker } from '../src/miniflare.ts';

type S = { id: string; seats: string[]; by: number; open: boolean; can: string[]; said: Record<string, string>; round: number; next: number; void: boolean };
const game: Game<S, string> = {
  id: 'asking', name: 'Asking', minSeats: 4, maxSeats: 4,
  setup: ({ seats, options }) => ({ id: String((options as any)?.id), seats: [...seats], by: 0, open: false, can: String((options as any)?.can ?? '').split('+'), said: {}, round: 0, next: Number((options as any)?.next ?? 0), void: !!(options as any)?.void }),
  activeSeats: (s) => (s.round > 2 ? [] : s.open ? s.seats.filter((x, i) => i !== s.by && !(x in s.said)) : [s.seats[s.by]]),
  asking: (s) => s.open,
  getLegalMoves: (s, seat) => (!game.activeSeats(s).includes(seat) ? [] : !s.open ? ['put'] : s.can.includes(seat) ? ['take', 'pass'] : ['pass']),
  applyMove(s, seat, move) {
    if (!s.open) return { ok: true, reveal: true, state: { ...s, open: true, said: {} }, events: [{ type: 'put', seat }] };
    const said = { ...s.said, [seat]: move };
    if (Object.keys(said).length < 3) return { ok: true, reveal: true, state: { ...s, said }, events: [] };
    const taker = s.seats.find((x) => said[x] === 'take');
    return { ok: true, reveal: true, state: { ...s, open: false, said: {}, by: s.next, round: s.round + 1 }, events: taker ? [{ type: 'took', seat: taker }] : [] };
  },
  projectView: (s) => ({ by: s.by, open: s.open, round: s.round }),
  computeBotMove: (s, seat) => (s.open ? 'pass' : game.getLegalMoves(s, seat)[0]),
  handleAbandon: (s) => (s.void ? { ...s, open: false } : s),
  outcome: (s) => (s.round > 2 ? { winners: ['s0'] } : null),
};

const HOLD = 700;
const WEEK = 1500;
const swap = (script: string, from: RegExp, to: string) => {
  assert.equal(script.match(from)?.length, 1, `${from} is in the room's code once`);
  return script.replace(from, to);
};
let script = await bundleWorker(build, 'index.ts');
script = swap(script, /HOLD_MS = [\de+_.* ]+;/, `HOLD_MS = ${HOLD};`);
script = swap(script, /STALLED_MS = [\de+_.* ]+;/, `STALLED_MS = ${WEEK};`);
/** Which calls to the rules fail: with a status, or with an answer that isn't the host's at all. `n` is 1 for the first. */
type Fails = (op: string, n: number) => number | 'broken' | undefined;
const rules = new Map<string, { calls: { op: string; at: number }[]; fails: Fails }>();
const alerts: { tableId: string; kind: string; seats: string[] }[] = [];
const mf = new Miniflare({
  modules: true,
  script,
  compatibilityDate: '2026-07-01',
  durableObjects: { ROOMS: { className: 'MatchRoom', useSQLite: true } },
  bindings: { INTERNAL_KEY: 'key' },
  serviceBindings: {
    async SANDBOX(req: any) {
      const { op, args } = await req.json();
      const { state, seat } = JSON.parse(args);
      const watched = rules.get(state?.id);
      if (watched) {
        const fails = watched.fails(op, watched.calls.push({ op, at: Date.now() }));
        if (fails === 'broken') return new MfResponse('error code: 1101', { status: 500 });
        if (fails) return new MfResponse(JSON.stringify({ error: 'Not now.', code: fails < 500 ? 'cpu' : 'host' }), { status: fails });
      }
      try {
        return new MfResponse(JSON.stringify({ value: JSON.stringify(callGame(game as unknown as Game, op, JSON.parse(args))) }));
      } catch (e) {
        return new MfResponse(JSON.stringify({ error: (e as Error).message }), { status: 422 });
      }
    },
    TELEMETRY: async (req: any) => {
      if (new URL(req.url).pathname === '/push') alerts.push(await req.json());
      return new MfResponse('{}');
    },
  },
});
after(() => mf.dispose());

const wait = (ms: number) => new Promise((done) => setTimeout(done, ms));
type Heard = { at: number; msg: any };
let tables = 0;

/** A table where only the seats in `can` could take what s0 puts down. The turn then goes to the seat at `next`. With `void`, a departure calls
 * the question off. */
async function table(can: string[], { bots = [] as string[], turnSeconds = undefined as number | undefined, away = [] as string[], next = 0, void: calledOff = false } = {}) {
  const id = `t${++tables}`;
  const ask = async (op: string, body: object = {}) => {
    const res = await mf.dispatchFetch(`http://room/room/${id}/${op}`, { method: 'POST', headers: { 'x-bgc-key': 'key' }, body: JSON.stringify(body) });
    return { status: res.status, body: (await res.json()) as any };
  };
  const seats = ['s0', 's1', 's2', 's3'];
  await ask('init', { version: 'v', seats, bots, seed: 'x', options: { id, can: can.join('+'), next, void: calledOff }, ...(turnSeconds ? { turnSeconds } : {}) });
  if (4 - bots.length >= 2) {
    for (const seat of seats.filter((s) => !bots.includes(s))) await ask('seatname', { seat, nickname: `P${seat}` });
  }
  const heard = new Map<string, Heard[]>();
  const latest = new Map<string, Frame>();
  const open = new Map<string, any>();
  const connect = async (who: string) => {
    const ws = (await mf.dispatchFetch(`http://room/room/${id}/ws`, { headers: { 'x-bgc-key': 'key', ...(who === 'watcher' ? {} : { 'x-bgc-seat': who }), upgrade: 'websocket' } })).webSocket!;
    const list: Heard[] = heard.get(who) ?? [];
    heard.set(who, list);
    open.set(who, ws);
    ws.addEventListener('message', (e: any) => {
      const msg = JSON.parse(String(e.data));
      list.push({ at: Date.now(), msg });
      if (msg.t === 'frame') latest.set(who, msg.frame);
    });
    ws.accept();
    await until(() => list.some((h) => h.msg.t === 'frame'));
  };
  const until = async (ok: () => boolean) => {
    for (let i = 0; i < 400 && !ok(); i++) await wait(10);
    assert.ok(ok(), `table ${id} went on`);
  };
  for (const who of [...seats.filter((s) => !bots.includes(s) && !away.includes(s)), 'watcher']) await connect(who);
  const frame = (who: string): Frame => latest.get(who)!;
  const say = (who: string, move: string) => open.get(who).send(JSON.stringify({ t: 'move', move, clientMoveId: `${who}-${move}` }));
  const put = async () => {
    say('s0', 'put');
    await until(() => [...latest.values()].every((f) => f.seq >= 1)); // everybody, as a test forgets what came before its next step
  };
  let from = Date.now();
  return {
    /** Counts the table's calls to the rules from now, and lets some fail. */
    rig(fails: Fails = () => undefined) {
      const watched = { calls: [] as { op: string; at: number }[], fails };
      rules.set(id, watched);
      return watched.calls;
    },
    id, ask, frame, say, put, until, connect, open,
    /** Forgets what came before now. */
    mark() { from = Date.now(); for (const list of heard.values()) list.length = 0; },
    /** Every message `who` has had since, without what a clock put in it, and when each came. */
    heard: (who: string) => heard.get(who)!.map((h) => ({ at: h.at - from, text: JSON.stringify(h.msg, (k, v) => (k === 'serverNowMs' || k === 'turnDeadlineMs' ? typeof v : v)) })),
  };
}
type Table = Awaited<ReturnType<typeof table>>;

/** Plays the same thing at two tables and compares what each of `who` heard. */
async function same(who: string[], tables: Promise<Table>[], play: (t: Table) => Promise<void>, slack = 450) {
  const [a, b] = await Promise.all(tables);
  await Promise.all([a, b].map(play));
  for (const t of [a, b]) await t.until(() => who.every((w) => t.frame(w).seq === t.frame('watcher').seq));
  await wait(100); // the last message, to whoever hears it last
  for (const w of who) {
    const [x, y] = [a.heard(w), b.heard(w)];
    assert.deepEqual(x.map((h) => h.text), y.map((h) => h.text), `${w} can tell the two apart`);
    x.forEach((h, i) => assert.ok(Math.abs(h.at - y[i].at) < slack, `${w} can tell by the time of message ${i}: ${h.at} and ${y[i].at} ms`));
  }
  return [a, b];
}

test('a bot that could take it and passes looks like a bot that could not', async () => {
  const at = (can: string[]) => table(can, { bots: ['s1'] });
  const [a] = await same(['s0', 's2', 's3', 'watcher'], [at(['s1']), at([])], async (t) => {
    t.mark();
    await t.put();
    await t.until(() => t.frame('watcher').seq === 2);
    await wait(100);
  });
  assert.deepEqual(a.frame('watcher').log.at(-1), { seq: 2, seat: '', events: [] });
});

test('nobody hears that an answer came in, whoever gave it, and bots say nothing until the last', async () => {
  // s1 is a bot with a choice at the first table and without one at the second. s2 and s3 both have one.
  const at = (can: string[]) => table(can, { bots: ['s1'] });
  await same(['s0', 'watcher', 's3'], [at(['s1', 's2', 's3']), at(['s2', 's3'])], async (t) => {
    await t.put();
    await wait(100);
    t.mark();
    t.say('s2', 'pass');
    await t.until(() => t.frame('s2').answered === true);
    await wait(200);
    for (const w of ['s0', 's3', 'watcher']) assert.deepEqual(t.heard(w), [], `${w} heard something`);
    t.say('s3', 'take');
    await t.until(() => t.frame('watcher').seq === 2);
    assert.deepEqual(t.frame('watcher').log.at(-1), { seq: 2, seat: 's3', events: [{ type: 'took', seat: 's3' }] });
  });
});

test('who leaves during a question takes with them whether they had a choice', async () => {
  // s1 leaves, and s2 has answered before or answers after. Then s1 alone was left, or nobody was.
  for (const first of [true, false]) {
    const [a] = await same(['s0', 's3', 'watcher'], [table(['s1', 's2', 's3']), table(['s2', 's3'])], async (t) => {
      await t.put();
      await wait(50);
      t.mark();
      if (first) t.say('s2', 'pass');
      if (first) await t.until(() => t.frame('s2').answered === true);
      assert.equal((await t.ask('leave', { seat: 's1' })).status, 200);
      if (!first) t.say('s2', 'pass');
      t.say('s3', 'pass');
      await t.until(() => t.frame('s3').answered === true);
      const { seq, asking } = t.frame('watcher');
      assert.deepEqual([seq, asking], [2, true], 'still open, with every answer in');
      await t.until(() => t.frame('watcher').seq === 3);
      assert.ok(t.heard('watcher').at(-1)!.at >= HOLD - 50);
    });
    assert.equal(a.frame('watcher').log.at(-1)!.seq, 3);
  }
});

test('with a clock running, a table goes on from a departure with the clock it had, and a time-out is told to nobody else', async () => {
  const [a] = await same(['s0', 's3', 'watcher'], [table(['s1', 's2'], { turnSeconds: 2 }), table(['s2'], { turnSeconds: 2 })], async (t) => {
    await t.put();
    t.mark();
    assert.equal((await t.ask('leave', { seat: 's1' })).status, 200);
    await wait(HOLD + 200);
    assert.equal(t.frame('watcher').seq, 2, 's2 still has time');
    await t.until(() => ['watcher', 's2'].every((w) => t.frame(w).seq === 3));
    assert.equal(t.frame('watcher').timedOutSeats, undefined);
    assert.ok(!t.heard('watcher').some((h) => h.text.includes('turn-timeout')));
    assert.deepEqual(t.frame('s2').log.at(-1)!.events.map((e) => e.type), ['turn-timeout']);
  });
  assert.equal(a.frame('watcher').asking, undefined);
});

test('after a week with no clock, everyone asked is marked alike, and only a player who never came by is out', async () => {
  // s1 is away all week, s2 has the page open. Only one of them holds the table up.
  for (const [gone, bots] of [['s1', ['s1']], ['s2', []]] as const) {
    const at = (can: string[]) => table(can, { away: ['s1'] });
    await same(['s0', 's3', 'watcher'], [at(['s1']), at(['s2'])], async (t) => {
      await t.put();
      assert.equal((await t.ask('expel', { by: 's0', seat: gone })).status, 409, 'not yet');
      await wait(WEEK + 50);
      t.mark();
      assert.equal((await t.ask('expel', { by: 's0', seat: gone })).status, 200);
      await t.until(() => t.frame('watcher').asking === undefined);
      assert.deepEqual(t.frame('watcher').bots, bots);
      assert.equal(t.frame('watcher').log.at(-1)!.seat, '');
    });
  }
  const t = await table(['s1'], { away: ['s1'] });
  await t.put();
  await wait(WEEK + 50);
  t.mark();
  await t.connect('s1');
  assert.deepEqual(t.frame('s1').timedOutSeats, ['s1', 's2', 's3']);
  assert.equal((await t.ask('expel', { by: 's0', seat: 's1' })).status, 200);
  await t.until(() => t.frame('s1').asking === undefined);
  assert.deepEqual(t.frame('s1').bots, [], 's1 came by, so keeps the seat');
});

test('the alert goes to a player with a choice alone, and an answer kept by the room is there after a reload', async () => {
  const t = await table(['s1', 's2'], { away: ['s1', 's3'] });
  alerts.length = 0;
  await t.put();
  await wait(100);
  assert.deepEqual(alerts.filter((x) => x.kind === 'turn').map((x) => x.seats), [['s1']]);
  t.say('s2', 'take');
  await t.until(() => t.frame('s2').answered === true);
  t.open.get('s2').close();
  await t.connect('s2');
  assert.equal(t.frame('s2').answered, true);
  t.say('s2', 'take'); // sent again after the reload
  await wait(100);
  assert.equal(t.frame('s2').seq, 1);
  await t.connect('s1');
  t.say('s1', 'pass');
  await t.until(() => t.frame('watcher').seq === 2);
  assert.deepEqual(t.frame('watcher').log.at(-1)!.events, [{ type: 'took', seat: 's2' }]);
});

test('how many had a choice does not show in how the question closes', async () => {
  // Every player with a choice gives an answer: all three asked at the first table, and two at the second. Then a clock closes it for whoever has not.
  await same(['s0', 'watcher'], [table(['s1', 's2', 's3']), table(['s2', 's3'])], async (t) => {
    await t.put();
    await wait(50);
    t.mark();
    for (const s of ['s1', 's2', 's3']) if (t.frame(s).legalMoves.length) t.say(s, 'pass');
    await t.until(() => t.frame('watcher').seq === 2);
  });
  await same(['s0', 'watcher'], [table(['s1', 's2', 's3'], { turnSeconds: 1 }), table(['s2'], { turnSeconds: 1 })], async (t) => {
    await t.put();
    t.mark();
    await t.until(() => t.frame('watcher').seq === 2);
  });
});

test('whoever has the turn after a question gets a whole clock and an alert, though they were asked and had no choice', async () => {
  const t = await table(['s2'], { turnSeconds: 3, away: ['s1'], next: 1 });
  await t.put();
  await wait(1200);
  alerts.length = 0;
  t.say('s2', 'pass');
  await t.until(() => t.frame('watcher').seq === 2);
  const { activeSeats, turnDeadlineMs, serverNowMs } = t.frame('watcher');
  assert.deepEqual(activeSeats, ['s1']);
  assert.ok(turnDeadlineMs! - serverNowMs! > 2800, `s1 has ${turnDeadlineMs! - serverNowMs!} of 3000 ms`);
  await wait(100);
  assert.deepEqual(alerts.filter((x) => x.kind === 'turn').map((x) => x.seats), [['s1']]);
});

test('a game that calls the question off when somebody leaves goes on, and its next question closes', async () => {
  const t = await table([], { void: true });
  await t.put();
  await t.until(() => t.frame('watcher').seq === 2); // nobody had a choice
  const u = await table(['s2'], { void: true });
  await u.put();
  assert.equal((await u.ask('leave', { seat: 's3' })).status, 200);
  await u.until(() => u.frame('s0').seq === 2 && !u.frame('s0').asking);
  u.open.get('s0').send(JSON.stringify({ t: 'move', move: 'put', clientMoveId: 'again' }));
  await u.until(() => u.frame('s2').asking === true);
  u.say('s2', 'pass');
  await u.until(() => u.frame('watcher').seq === 4);
});

/** A table where s2 has answered, and s3's answer is the last to wait for: s1 has no choice. The room's calls for it are 1 and 2 for the answer
 * itself, 3 for how the question stands, 4 for what s1 can say, 5 to 7 to play all three and 8 for whose turn comes of it. */
async function oneToGo() {
  const t = await table(['s2', 's3']);
  await t.put();
  t.say('s2', 'pass');
  await t.until(() => t.frame('s2').answered === true);
  return t;
}
const LAST_CALLS = [3, 4, 5, 6, 7, 8];
/** Long enough for a second try, had there been one. */
const TRIED = 600;

test('a question closes although one call to the rules fails', async () => {
  await Promise.all(LAST_CALLS.flatMap((bad) => ([503, 'broken'] as const).map(async (how) => {
    const t = await oneToGo();
    t.rig((_, n) => (n === bad ? how : undefined));
    t.say('s3', 'take');
    await t.until(() => ['s0', 's1', 's2', 's3', 'watcher'].every((w) => t.frame(w).seq === 2));
    assert.deepEqual(t.frame('watcher').log.map((e) => e.seat), ['s3'], `call ${bad}`);
    assert.deepEqual(t.frame('watcher').log.at(-1)!.events, [{ type: 'took', seat: 's3' }]);
  })));
});

test('a question that could not close does when anybody at the table loads it again, and once, though two do', async () => {
  for (const back of [['s0'], ['s1', 's3']]) {
    const t = await oneToGo();
    t.rig((_, n) => (n === 4 || n === 5 ? 503 : undefined));
    t.say('s3', 'take');
    await t.until(() => t.frame('s3').answered === true);
    await wait(TRIED);
    assert.deepEqual([t.frame('watcher').seq, t.frame('watcher').turnDeadlineMs], [1, undefined], 'stuck, with no clock');
    const calls = t.rig();
    await Promise.all(back.map(t.connect));
    await t.until(() => ['s0', 's1', 's2', 's3', 'watcher'].every((w) => t.frame(w).seq === 2));
    await wait(100);
    assert.equal(calls.filter((c) => c.op === 'apply').length, 3, 'each answer is played once');
    assert.deepEqual(t.frame('watcher').log.map((e) => e.seat), ['s3']);
    t.open.get('s0').send(JSON.stringify({ t: 'move', move: 'put', clientMoveId: 'again' }));
    await t.until(() => t.frame('watcher').seq === 3);
  }
});

test("a bot's turn is played although a call to the rules fails, or when somebody loads the table again", async () => {
  // It is s0's turn, and s0 leaves.
  const leaves = async (fails: Fails) => {
    const t = await table(['s2']);
    const calls = t.rig(fails);
    assert.equal((await t.ask('leave', { seat: 's0' })).status, 200);
    return { t, bots: () => calls.filter((c) => c.op === 'bot').length };
  };
  for (const how of [503, 'broken'] as const) {
    let failed = false;
    const { t, bots } = await leaves((op) => (op === 'bot' && !failed ? ((failed = true), how) : undefined));
    await t.until(() => t.frame('watcher').seq === 2);
    assert.equal(bots(), 2);
  }
  // Two tries for a host that may be back in a moment, and one for rules that say no or take too long.
  for (const [status, tries] of [[503, 2], [422, 1]]) {
    const { t, bots } = await leaves((op) => (op === 'bot' ? status : undefined));
    await wait(TRIED);
    assert.deepEqual([t.frame('watcher').seq, bots()], [1, tries]);
    const calls = t.rig();
    await Promise.all(['s1', 's3'].map(t.connect));
    await t.until(() => ['s1', 's2', 's3', 'watcher'].every((w) => t.frame(w).seq === 2));
    await wait(100);
    assert.equal(calls.filter((c) => c.op === 'bot').length, 1, 'the bot moves once');
    assert.deepEqual(t.frame('watcher').log.map((e) => e.seat), ['s0']);
  }
});

test('a table that waits for a player does nothing when somebody loads it', async () => {
  const t = await table(['s2', 's3']);
  const loads = async (allowed: string[]) => {
    await wait(100);
    t.mark();
    const calls = t.rig();
    await t.connect('s1');
    await wait(TRIED);
    assert.deepEqual([...new Set(calls.map((c) => c.op))].sort(), allowed);
    for (const w of ['s0', 's2', 's3', 'watcher']) assert.deepEqual(t.heard(w), [], `${w} heard something`);
  };
  await loads(['view']);
  await t.put();
  t.say('s2', 'pass');
  await t.until(() => t.frame('s2').answered === true);
  await loads(['status', 'view']);
  assert.equal(t.frame('watcher').seq, 1);
});

test('a call that fails while others are still to answer holds up nothing, as that would tell them of the answer', async () => {
  const t = await table(['s2', 's3']);
  await t.put();
  await wait(100);
  t.mark();
  const calls = t.rig((_, n) => (n === 3 ? 503 : undefined));
  t.say('s2', 'pass');
  await t.until(() => t.frame('s2').answered === true);
  assert.deepEqual(calls.map((c) => c.op), ['status', 'apply', 'status', 'status', 'view']);
  assert.ok(calls[3].at - calls[2].at < 150, `the next call came after ${calls[3].at - calls[2].at} ms`);
  for (const w of ['s0', 's1', 's3', 'watcher']) assert.deepEqual(t.heard(w), [], `${w} heard something`);
});
