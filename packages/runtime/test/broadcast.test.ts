// Tests concurrent seat frame projection in MatchRoom.broadcast under Miniflare with a stubbed SANDBOX binding.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { resolve } from 'node:path';
import { build } from 'esbuild';
import { Miniflare, Response as MfResponse } from 'miniflare';

const workerEntry = resolve(import.meta.dirname, '../src/worker/index.ts');
const KEY = 'test-internal-key';

let workerScript: Promise<string> | undefined;
const bundleWorker = () =>
  (workerScript ??= build({
    entryPoints: [workerEntry],
    bundle: true,
    write: false,
    format: 'esm',
    platform: 'browser',
    target: 'es2022',
    external: ['cloudflare:workers'],
    logLevel: 'silent',
  }).then((r) => r.outputFiles[0].text));

interface SandboxControl {
  viewDelayMs: number;
  inFlight: number;
  maxInFlight: number;
  viewCalls: { seat: string | null; seq: number }[];
  failViewForSeat: string | null;
  crashView?: (seat: string | null) => void;
  failSetup: boolean;
  failTelemetry: boolean;
  endAfterMoves: number;
  onViewStart?: (seat: string | null, seq: number) => void;
  telemetryPayloads: any[];
  resetMetrics(): void;
}

async function startRoomHarness() {
  const control: SandboxControl = {
    viewDelayMs: 0,
    inFlight: 0,
    maxInFlight: 0,
    viewCalls: [],
    failViewForSeat: null,
    failSetup: false,
    failTelemetry: false,
    endAfterMoves: Infinity,
    onViewStart: undefined,
    telemetryPayloads: [],
    resetMetrics() {
      this.inFlight = 0;
      this.maxInFlight = 0;
      this.viewCalls = [];
    },
  };

  const mf = new Miniflare({
    modules: true,
    script: await bundleWorker(),
    compatibilityDate: '2026-07-01',
    durableObjects: { ROOMS: { className: 'MatchRoom', useSQLite: true } },
    bindings: { INTERNAL_KEY: KEY },
    serviceBindings: {
      async SANDBOX(req: any) {
        const { op, args: rawArgs } = await req.json();
        const args = JSON.parse(rawArgs);
        if (op === 'setup' && control.failSetup) return new MfResponse(JSON.stringify({ error: 'setup failed' }), { status: 422 });
        if (op === 'setup') {
          return new MfResponse(JSON.stringify({ value: JSON.stringify({ seq: 0, seats: args.seats, moves: [] }) }));
        }
        if (op === 'status') {
          if (args.state.moves.length >= control.endAfterMoves)
            return new MfResponse(JSON.stringify({ value: JSON.stringify({ activeSeats: [], outcome: { winners: ['s1'] } }) }));
          const abandoned = new Set<string>(args.state.abandoned ?? []);
          const activeSeats = args.state.seats.filter((s: string) => !abandoned.has(s));
          return new MfResponse(JSON.stringify({ value: JSON.stringify({ activeSeats, outcome: null }) }));
        }
        if (op === 'apply') {
          const next = {
            ...args.state,
            seq: args.state.seq + 1,
            moves: [...args.state.moves, { seat: args.seat, move: args.move }],
          };
          return new MfResponse(
            JSON.stringify({ value: JSON.stringify({ ok: true, state: next, events: [{ type: 'step', seat: args.seat }] }) }),
          );
        }
        if (op === 'abandon') {
          return new MfResponse(
            JSON.stringify({ value: JSON.stringify({ ...args.state, abandoned: [...(args.state.abandoned ?? []), args.seat] }) }),
          );
        }
        if (op === 'bot') {
          return new MfResponse(JSON.stringify({ value: JSON.stringify({ kind: 'step' }) }));
        }
        if (op === 'view') {
          control.inFlight++;
          if (control.inFlight > control.maxInFlight) control.maxInFlight = control.inFlight;
          control.viewCalls.push({ seat: args.seat, seq: args.state.seq });
          control.onViewStart?.(args.seat, args.state.seq);
          try {
            if (control.viewDelayMs > 0) {
              await new Promise((r) => setTimeout(r, control.viewDelayMs));
            }
            try {
              control.crashView?.(args.seat);
            } catch (error) {
              return new MfResponse(JSON.stringify({ error: (error as Error).message, code: 'THREW' }), { status: 422 });
            }
            if (control.failViewForSeat !== null && args.seat === control.failViewForSeat) {
              return new MfResponse(JSON.stringify({ error: `view failed for ${args.seat}` }), { status: 422 });
            }
            const value = {
              activeSeats: args.state.seats,
              view: {
                seat: args.seat,
                seq: args.state.seq,
                secret: `secret-${args.seat}-${args.state.seq}`,
                moveCount: args.state.moves.length,
              },
              legalMoves: [{ kind: 'step' }],
              outcome: null,
            };
            return new MfResponse(JSON.stringify({ value: JSON.stringify(value) }));
          } finally {
            control.inFlight--;
          }
        }
        return new MfResponse(JSON.stringify({ error: `unsupported op ${op}` }), { status: 422 });
      },
      async TELEMETRY(req: any) {
        const body = await req.json();
        if (new URL(req.url).pathname === '/push') return new MfResponse('{}'); // alerts are push.test.ts's subject
        control.telemetryPayloads.push(body);
        return new MfResponse('{}', { status: control.failTelemetry ? 500 : 200 });
      },
    },
  });

  await mf.ready;

  async function initTable(tableId: string, seats: string[]) {
    const res = await mf.dispatchFetch(`http://room/room/${tableId}/init`, {
      method: 'POST',
      headers: { 'x-bgc-key': KEY, 'content-type': 'application/json' },
      body: JSON.stringify({ version: 'stub@1.0.0', seats, bots: [], seed: 'seed-1' }),
    });
    assert.equal(res.status, 200);
    const started = await res.json();
    for (const seat of seats) {
      const sRes = await mf.dispatchFetch(`http://room/room/${tableId}/seatname`, {
        method: 'POST',
        headers: { 'x-bgc-key': KEY, 'content-type': 'application/json' },
        body: JSON.stringify({ seat, nickname: seat }),
      });
      assert.equal(sRes.status, 200);
    }
    return started;
  }

  async function connectSeat(tableId: string, seat: string) {
    const res = await mf.dispatchFetch(`http://room/room/${tableId}/ws`, {
      headers: { Upgrade: 'websocket', 'x-bgc-key': KEY, 'x-bgc-seat': seat },
    });
    assert.equal(res.status, 101);
    const ws = res.webSocket!;
    const inbox: string[] = [];
    const waiting: ((raw: string) => void)[] = [];
    ws.addEventListener('message', (e: any) => {
      const raw = String(e.data);
      if (waiting.length) waiting.shift()!(raw);
      else inbox.push(raw);
    });
    ws.accept();
    const nextRaw = () => new Promise<string>((done) => (inbox.length ? done(inbox.shift()!) : waiting.push(done)));
    const next = async () => JSON.parse(await nextRaw());
    return { ws, nextRaw, next };
  }

  return { mf, control, initTable, connectSeat };
}

test('broadcast projects distinct seats concurrently, deduplicates duplicate sockets, and tolerates closed sockets', async () => {
  const { mf, control, initTable, connectSeat } = await startRoomHarness();
  try {
    const seats = ['s0', 's1', 's2', 's3'];
    await initTable('t1', seats);

    // Connect all 4 seats plus a duplicate socket for s0 and an extra socket for s1 that will close mid-broadcast.
    const s0a = await connectSeat('t1', 's0');
    const s0b = await connectSeat('t1', 's0');
    const s1a = await connectSeat('t1', 's1');
    const s1Closing = await connectSeat('t1', 's1');
    const s2 = await connectSeat('t1', 's2');
    const s3 = await connectSeat('t1', 's3');

    const initialFrames = await Promise.all([s0a.next(), s0b.next(), s1a.next(), s1Closing.next(), s2.next(), s3.next()]);
    for (const msg of initialFrames) {
      assert.equal(msg.t, 'frame');
      assert.equal(msg.frame.seq, 0);
    }

    // Reset metrics, add artificial view latency, and close s1Closing while view calls are in flight.
    control.resetMetrics();
    control.viewDelayMs = 40;
    let closedDuringBroadcast = false;
    control.onViewStart = (_seat, seq) => {
      if (seq === 1 && !closedDuringBroadcast) {
        closedDuringBroadcast = true;
        s1Closing.ws.close(1000, 'closing mid-broadcast');
      }
    };

    s0a.ws.send(JSON.stringify({ t: 'move', move: { kind: 'step' }, clientMoveId: 'm1' }));

    const [raw0a, raw0b, raw1a, raw2, raw3] = await Promise.all([
      s0a.nextRaw(),
      s0b.nextRaw(),
      s1a.nextRaw(),
      s2.nextRaw(),
      s3.nextRaw(),
    ]);

    assert.ok(control.maxInFlight > 1, `expected concurrent view calls (maxInFlight > 1), got ${control.maxInFlight}`);
    assert.equal(control.viewCalls.length, seats.length, 'view should run once per distinct connected seat');
    assert.deepEqual(
      control.viewCalls.map((c) => c.seat).sort(),
      [...seats].sort(),
      'every distinct connected seat should be projected once',
    );

    // Duplicate sockets for the same seat receive identical serialized payloads.
    assert.equal(raw0a, raw0b, 'duplicate sockets for the same seat should receive identical payloads');

    // Every surviving socket receives its own seat-specific frame at seq 1.
    for (const [seat, raw] of [
      ['s0', raw0a],
      ['s1', raw1a],
      ['s2', raw2],
      ['s3', raw3],
    ] as const) {
      const msg = JSON.parse(raw);
      assert.equal(msg.t, 'frame');
      assert.equal(msg.frame.seq, 1);
      assert.equal(msg.frame.seat, seat);
      assert.equal(msg.frame.view.secret, `secret-${seat}-1`);
    }

    for (const client of [s0a, s0b, s1a, s2, s3]) client.ws.close();
  } finally {
    await mf.dispose();
  }
});

test('broadcast propagates RulesError without stalling this.chain', async () => {
  const { mf, control, initTable, connectSeat } = await startRoomHarness();
  try {
    const seats = ['s0', 's1', 's2'];
    await initTable('t2', seats);

    const s0 = await connectSeat('t2', 's0');
    const s1 = await connectSeat('t2', 's1');
    const s2 = await connectSeat('t2', 's2');

    await Promise.all([s0.next(), s1.next(), s2.next()]);

    control.resetMetrics();
    control.viewDelayMs = 25;
    control.failViewForSeat = 's1';

    s0.ws.send(JSON.stringify({ t: 'move', move: { kind: 'step' }, clientMoveId: 'm-err' }));

    // s0 gets its fulfilled frame AND the error message for the failed broadcast; s2 gets its fulfilled frame.
    const s0Messages = [await s0.next(), await s0.next()];
    const s2Msg = await s2.next();

    const s0Frame = s0Messages.find((m) => m.t === 'frame');
    const s0Error = s0Messages.find((m) => m.t === 'error');
    assert.ok(s0Frame, 's0 should receive its fulfilled frame');
    assert.equal(s0Frame.frame.seq, 1);
    assert.ok(s0Error, 'sender should receive the propagated RulesError');
    assert.equal(s0Error.clientMoveId, 'm-err');
    assert.equal(s0Error.error, 'The game’s rules failed. Try again.');
    assert.doesNotMatch(JSON.stringify(s0Messages), /view failed for s1/);

    assert.equal(s2Msg.t, 'frame');
    assert.equal(s2Msg.frame.seq, 1);
    assert.equal(s2Msg.frame.seat, 's2');

    // Subsequent room work on this.chain must still run after the error.
    control.failViewForSeat = null;
    control.viewDelayMs = 0;
    s1.ws.send(JSON.stringify({ t: 'sync' }));
    const synced = await s1.next();
    assert.equal(synced.t, 'frame');
    assert.equal(synced.frame.seq, 1);
    assert.equal(synced.frame.seat, 's1');

    for (const client of [s0, s1, s2]) client.ws.close();
  } finally {
    await mf.dispose();
  }
});

test('an undo followed by two bot moves sends a full frame, then one frame for each bot', async () => {
  let replayBots = false;
  const mf = new Miniflare({
    modules: true,
    script: await bundleWorker(),
    compatibilityDate: '2026-07-01',
    durableObjects: { ROOMS: { className: 'MatchRoom', useSQLite: true } },
    bindings: { INTERNAL_KEY: KEY },
    serviceBindings: {
      async SANDBOX(req: any) {
        const { op, args: rawArgs } = await req.json();
        const args = JSON.parse(rawArgs);
        const active = (s: { moves: { seat: string }[] }) =>
          replayBots && s.moves.length === 1 ? ['s1'] : replayBots && s.moves.length === 2 && s.moves[1].seat === 's1' ? ['s2'] : ['s0'];
        if (op === 'setup') return new MfResponse(JSON.stringify({ value: JSON.stringify({ seq: 0, seats: args.seats, moves: [] }) }));
        if (op === 'status') return new MfResponse(JSON.stringify({ value: JSON.stringify({ activeSeats: active(args.state), outcome: null }) }));
        if (op === 'bot') return new MfResponse(JSON.stringify({ value: JSON.stringify({ kind: 'bot-step', by: args.seat }) }));
        if (op === 'apply') {
          const next = { ...args.state, seq: args.state.seq + 1, moves: [...args.state.moves, { seat: args.seat, move: args.move }] };
          return new MfResponse(JSON.stringify({ value: JSON.stringify({ ok: true, state: next, events: [{ type: 'step', seat: args.seat }] }) }));
        }
        if (op === 'view') {
          return new MfResponse(JSON.stringify({ value: JSON.stringify({ activeSeats: active(args.state), view: { seq: args.state.seq }, legalMoves: [{ kind: 'step' }], outcome: null }) }));
        }
        return new MfResponse(JSON.stringify({ error: `unsupported op ${op}` }), { status: 422 });
      },
      async TELEMETRY() { return new MfResponse('{}'); },
    },
  });

  await mf.ready;
  try {
    const init = await mf.dispatchFetch('http://room/room/undo-bots/init', {
      method: 'POST',
      headers: { 'x-bgc-key': KEY, 'content-type': 'application/json' },
      body: JSON.stringify({ version: 'stub@1.0.0', seats: ['s0', 's1', 's2'], bots: ['s1', 's2'], seed: 'seed-undo' }),
    });
    assert.equal(init.status, 200);

    const wsRes = await mf.dispatchFetch('http://room/room/undo-bots/ws', { headers: { Upgrade: 'websocket', 'x-bgc-key': KEY, 'x-bgc-seat': 's0' } });
    assert.equal(wsRes.status, 101);
    const ws = wsRes.webSocket!;
    const inbox: any[] = [];
    const waiting: ((m: any) => void)[] = [];
    ws.addEventListener('message', (e: any) => { const m = JSON.parse(String(e.data)); waiting.length ? waiting.shift()!(m) : inbox.push(m); });
    ws.accept();
    const next = () => new Promise<any>((done) => (inbox.length ? done(inbox.shift()) : waiting.push(done)));

    assert.equal((await next()).frame.seq, 0);
    ws.send(JSON.stringify({ t: 'move', move: { kind: 'step', n: 1 }, clientMoveId: 'm1' }));
    assert.equal((await next()).logFromSeq, 0);
    ws.send(JSON.stringify({ t: 'move', move: { kind: 'step', n: 2 }, clientMoveId: 'm2' }));
    assert.equal((await next()).logFromSeq, 1);

    // Undo move 2 and trigger two bot moves, advancing seq from 2 to 3 while replacing entry 2.
    replayBots = true;
    ws.send(JSON.stringify({ t: 'undo' }));
    const [undone, first, second] = [await next(), await next(), await next()];
    assert.equal(undone.logFromSeq, undefined, 'an undo sends a full frame');
    assert.deepEqual(undone.frame.log.map((e: any) => e.seq), [1]);
    assert.deepEqual([first, second].map((m) => m.frame.rev - undone.frame.rev), [1, 2], 'each board has the number it had when it was the newest');
    for (const [msg, seq, seat] of [[first, 2, 's1'], [second, 3, 's2']] as const) {
      assert.equal(msg.logFromSeq, seq - 1);
      assert.equal(msg.frame.seq, seq);
      assert.equal(msg.frame.view.seq, seq, 'each frame shows the table as it stood after that bot moved');
      assert.deepEqual(msg.frame.log.map((e: any) => ({ seq: e.seq, seat: e.seat })), [{ seq, seat }]);
      assert.equal(msg.frame.legalMoves.length, seq === 3 ? 1 : 0, 'nothing can be played on a table the bots have moved past');
    }
    ws.close();
  } finally {
    await mf.dispose();
  }
});

test('abandonSeat closes sockets, broadcast skips bot seats, and commit telemetry includes bots', async () => {
  const { mf, control, initTable, connectSeat } = await startRoomHarness();
  try {
    await initTable('t3', ['s0', 's1']);
    const s0 = await connectSeat('t3', 's0');
    const s1 = await connectSeat('t3', 's1');
    await Promise.all([s0.next(), s1.next()]);

    control.resetMetrics();
    const s0Closed = new Promise<number>((done) => s0.ws.addEventListener('close', (e: any) => done(e.code)));
    const abRes = await mf.dispatchFetch('http://room/room/t3/abandon', {
      method: 'POST',
      headers: { 'x-bgc-key': KEY, 'content-type': 'application/json' },
      body: JSON.stringify({ seat: 's0' }),
    });
    assert.equal(abRes.status, 200);

    const revoked = await s0.next();
    assert.equal(revoked.t, 'revoked');
    assert.equal(revoked.kind, 'bot_takeover');
    assert.equal(await s0Closed, 4410);

    const s1Frame = await s1.next();
    assert.equal(s1Frame.t, 'frame');
    assert.ok(s1Frame.frame.bots.includes('s0'));
    assert.ok(!control.viewCalls.some((c) => c.seat === 's0'), 'broadcast must not project views for bot seats');

    const lastTelemetry = control.telemetryPayloads.at(-1);
    assert.deepEqual(lastTelemetry?.bots, ['s0']);
    const bots = await mf.dispatchFetch('http://room/room/t3/bots', { headers: { 'x-bgc-key': KEY } });
    assert.deepEqual(await bots.json(), { bots: ['s0'] });

    s1.ws.close();
  } finally {
    await mf.dispose();
  }
});

test('a lobby outlives a start that fails, refuses a seat a bot took, and passes the host role on', async () => {
  const { mf, control, connectSeat } = await startRoomHarness();
  const room = async (table: string, op: string, body?: unknown) => {
    const res = await mf.dispatchFetch(`http://room/room/${table}/${op}`, {
      method: 'POST',
      headers: { 'x-bgc-key': KEY, 'content-type': 'application/json' },
      body: JSON.stringify(body ?? {}),
    });
    return { status: res.status, body: (await res.json()) as any };
  };
  const init = { version: 'stub@1.0.0', bots: [], seed: 'seed-1' };
  try {
    // A game that can't start is refused as the table is made.
    control.failSetup = true;
    assert.equal((await room('bad', 'init', { ...init, seats: ['s0', 's1'] })).status, 422);
    control.failSetup = false;

    await room('l1', 'init', { ...init, seats: ['s0', 's1'] });
    assert.deepEqual((await room('l1', 'seatname', { seat: 's0', nickname: 'Ann' })).body, { ok: true, started: false });
    control.failSetup = true;
    assert.equal((await room('l1', 'seatname', { seat: 's1', nickname: 'Bo' })).status, 422);
    const ann = await connectSeat('l1', 's0');
    const waiting = await ann.next();
    assert.equal(waiting.t, 'lobby');
    assert.deepEqual(waiting.lobby.seatNames, { s0: 'Ann' }, 'the seat that could not start the match is open again');
    control.failSetup = false;
    assert.equal((await room('l1', 'seatname', { seat: 's1', nickname: 'Bo' })).body.started, true);
    assert.equal((await ann.next()).t, 'frame');
    ann.ws.close();

    control.endAfterMoves = 2; // bots play this game to its end
    // The host leaves: the next player hosts, and only they may start.
    await room('l2', 'init', { ...init, seats: ['s0', 's1', 's2'] });
    await room('l2', 'seatname', { seat: 's0', nickname: 'Ann' });
    await room('l2', 'seatname', { seat: 's1', nickname: 'Bo' });
    assert.equal((await room('l2', 'start', { by: 's1' })).status, 403);
    assert.deepEqual((await room('l2', 'leave', { seat: 's0' })).body.bots, ['s0']);
    assert.deepEqual((await room('l2', 'bots')).body, { bots: ['s0'] });
    assert.deepEqual((await room('l2', 'start', { by: 's1' })).body.bots, ['s0', 's2']);
    // Someone who was joining as it started is told, rather than given a bot's seat.
    assert.equal((await room('l2', 'seatname', { seat: 's2', nickname: 'Cy' })).status, 409);

    // A join whose answer was lost: the room has the name, the catalogue gave the seat back, so a bot plays it.
    await room('l6', 'init', { ...init, seats: ['s0', 's1', 's2'] });
    await room('l6', 'seatname', { seat: 's0', nickname: 'Ann' });
    await room('l6', 'seatname', { seat: 's1', nickname: 'Lost' });
    assert.deepEqual((await room('l6', 'start', { by: 's0', held: ['s0'] })).body.bots, ['s2', 's1']);

    // A seat left before the match is owed to the catalogue until it answers, though the room has no match yet.
    await room('l3', 'init', { ...init, seats: ['s0', 's1', 's2'] });
    await room('l3', 'seatname', { seat: 's0', nickname: 'Ann' });
    control.telemetryPayloads.length = 0;
    control.failTelemetry = true;
    await room('l3', 'leave', { seat: 's0' });
    control.failTelemetry = false;
    await room('l3', 'log');
    await room('l3', 'log');
    assert.deepEqual(control.telemetryPayloads, [{ tableId: 'l3', bots: ['s0'] }, { tableId: 'l3', bots: ['s0'] }]);

    // A player the first frame can't be made for is cut off to reconnect, not left on the waiting table.
    await room('l4', 'init', { ...init, seats: ['s0', 's1'] });
    await room('l4', 'seatname', { seat: 's0', nickname: 'Ann' });
    const missed = await connectSeat('l4', 's0');
    assert.equal((await missed.next()).t, 'lobby');
    const closed = new Promise<number>((done) => missed.ws.addEventListener('close', (e: any) => done(e.code)));
    control.failViewForSeat = 's0';
    assert.equal((await room('l4', 'seatname', { seat: 's1', nickname: 'Bo' })).body.started, true);
    control.failViewForSeat = null;
    assert.equal(await closed, 1011);

    // A withdrawn version takes no more players, waiting or not.
    await room('l5', 'init', { ...init, seats: ['s0', 's1'] });
    for (const table of ['l4', 'l5']) {
      await room(table, 'revoke', { reason: 'Broken rules' });
      assert.equal((await room(table, 'seatname', { seat: 's1', nickname: 'Di' })).status, 410);
    }
  } finally {
    await mf.dispose();
  }
});

test('a throwing view cannot disclose another hand to a player, spectator or public frame', async () => {
  const { mf, control, initTable, connectSeat } = await startRoomHarness();
  try {
    await initTable('private', ['s0', 's1']);
    const secret = 's0-hand-ace-of-spades';
    control.crashView = () => { throw new Error(secret); };
    const expected = 'The game’s rules failed. Try again.';
    for (const seat of ['s1', '']) {
      const client = await connectSeat('private', seat);
      try {
        for (const action of ['connect', 'sync']) {
          if (action === 'sync') client.ws.send(JSON.stringify({ t: 'sync' }));
          const raw = await client.nextRaw();
          assert.ok(!raw.includes(secret));
          assert.deepEqual(JSON.parse(raw), { t: 'error', error: expected });
        }
      } finally {
        client.ws.close();
      }
    }
    const response = await mf.dispatchFetch('http://room/room/private/spectate', { headers: { 'x-bgc-key': KEY } });
    assert.equal(response.status, 422);
    assert.deepEqual(await response.json(), { error: expected });
  } finally {
    await mf.dispose();
  }
});
