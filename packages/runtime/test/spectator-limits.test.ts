// Regression tests for spectator WebSocket rate-limit isolation, pre-queue filtering, public frame cache invalidation, and connection caps.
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
  applyDelayMs: number;
  viewCalls: { seat: string | null; seq: number }[];
  applyCalls: number;
  reportStatus: number;
  reports: { tableId: string; moves: number }[];
  resetMetrics(): void;
}

async function startRoomHarness() {
  const control: SandboxControl = {
    viewDelayMs: 0,
    applyDelayMs: 0,
    viewCalls: [],
    applyCalls: 0,
    reportStatus: 200,
    reports: [],
    resetMetrics() {
      this.viewCalls = [];
      this.applyCalls = 0;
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
        if (op === 'setup') {
          return new MfResponse(JSON.stringify({ value: JSON.stringify({ seq: 0, seats: args.seats, moves: [] }) }));
        }
        if (op === 'status') {
          return new MfResponse(JSON.stringify({ value: JSON.stringify({ activeSeats: args.state.seats, outcome: null }) }));
        }
        if (op === 'apply') {
          control.applyCalls++;
          if (control.applyDelayMs > 0) await new Promise((r) => setTimeout(r, control.applyDelayMs));
          const next = {
            ...args.state,
            seq: args.state.seq + 1,
            moves: [...args.state.moves, { seat: args.seat, move: args.move }],
          };
          return new MfResponse(
            JSON.stringify({ value: JSON.stringify({ ok: true, state: next, events: [{ type: 'ok', seat: args.seat }] }) }),
          );
        }
        if (op === 'view') {
          control.viewCalls.push({ seat: args.seat, seq: args.state.seq });
          if (control.viewDelayMs > 0) await new Promise((r) => setTimeout(r, control.viewDelayMs));
          const value = {
            activeSeats: args.state.seats,
            view: { seat: args.seat, seq: args.state.seq, moveCount: args.state.moves.length },
            legalMoves: args.seat ? [{ kind: 'ok' }] : [],
            outcome: null,
          };
          return new MfResponse(JSON.stringify({ value: JSON.stringify(value) }));
        }
        return new MfResponse(JSON.stringify({ error: `unsupported op ${op}` }), { status: 422 });
      },
      async TELEMETRY(req: any) {
        control.reports.push(await req.json());
        return new MfResponse('{}', { status: control.reportStatus });
      },
    },
  });

  await mf.ready;

  async function initTable(tableId: string, seats: string[], extra: Record<string, unknown> = {}) {
    const bots = Array.isArray(extra.bots) ? (extra.bots as string[]) : [];
    const res = await mf.dispatchFetch(`http://room/room/${tableId}/init`, {
      method: 'POST',
      headers: { 'x-bgc-key': KEY, 'content-type': 'application/json' },
      body: JSON.stringify({ version: 'stub@1.0.0', seats, bots, seed: 'seed-1', ...extra }),
    });
    assert.equal(res.status, 200);
    const body = (await res.json()) as any;
    const humans = seats.filter((s) => !bots.includes(s));
    if (humans.length >= 2) {
      for (const seat of humans) {
        const joinRes = await mf.dispatchFetch(`http://room/room/${tableId}/seatname`, {
          method: 'POST',
          headers: { 'x-bgc-key': KEY, 'content-type': 'application/json' },
          body: JSON.stringify({ seat, nickname: `Player ${seat}` }),
        });
        assert.equal(joinRes.status, 200);
      }
    }
    return body;
  }

  async function rawConnect(tableId: string, seat: string | null) {
    const headers: Record<string, string> = { Upgrade: 'websocket', 'x-bgc-key': KEY };
    if (seat !== null) headers['x-bgc-seat'] = seat;
    return mf.dispatchFetch(`http://room/room/${tableId}/ws`, { headers });
  }

  async function connect(tableId: string, seat: string | null) {
    const res = await rawConnect(tableId, seat);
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
    const nextOfType = async (t: string, maxMsgs = 100) => {
      for (let i = 0; i < maxMsgs; i++) {
        const msg = await next();
        if (msg.t === t) return msg;
      }
      throw new Error(`Did not receive message of type ${t}`);
    };
    return { ws, nextRaw, next, nextOfType };
  }

  return { mf, control, initTable, rawConnect, connect };
}

test('spectator burst of sync or disallowed messages cannot starve a seated player move', async () => {
  const { mf, control, initTable, connect } = await startRoomHarness();
  try {
    await initTable('t-burst', ['s0', 's1']);
    const s0 = await connect('t-burst', 's0');
    const spec1 = await connect('t-burst', null);
    const spec2 = await connect('t-burst', null);

    assert.equal((await s0.next()).t, 'frame');
    assert.equal((await spec1.next()).t, 'frame');
    assert.equal((await spec2.next()).t, 'frame');

    // Add sandbox latency so any queued jobs actually occupy pendingJobs.
    control.viewDelayMs = 40;
    control.resetMetrics();

    // Send 40 sync frames and 20 disallowed move frames from spectators.
    for (let i = 0; i < 40; i++) {
      spec1.ws.send(JSON.stringify({ t: 'sync' }));
    }
    for (let i = 0; i < 20; i++) {
      spec2.ws.send(JSON.stringify({ t: 'move', move: { kind: 'ok' }, clientMoveId: `bad-${i}` }));
    }
    await new Promise((r) => setTimeout(r, 15));

    // Seated player s0 submits a legitimate move and must succeed without seeing "The room is busy."
    s0.ws.send(JSON.stringify({ t: 'move', move: { kind: 'ok' }, clientMoveId: 'legit-move-1' }));
    const s0Reply = await s0.next();
    assert.equal(s0Reply.t, 'frame', `expected seated player move to succeed, got: ${JSON.stringify(s0Reply)}`);
    assert.equal(s0Reply.frame.seq, 1);

    // Also test cache-miss burst: after seq 1 commit invalidated cache, 10 distinct spectators each send sync concurrently.
    const extraSpecs = await Promise.all(Array.from({ length: 10 }, () => connect('t-burst', null)));
    await Promise.all(extraSpecs.map((sp) => sp.next()));
    // Commit another move to invalidate the cache again, then burst sync from all 10 spectators simultaneously.
    s0.ws.send(JSON.stringify({ t: 'move', move: { kind: 'ok' }, clientMoveId: 'legit-move-2' }));
    const s0Seq2 = await s0.next();
    assert.equal(s0Seq2.t, 'frame');
    assert.equal(s0Seq2.frame.seq, 2);
    // Drain broadcast frames on extraSpecs before bursting sync.
    await Promise.all(extraSpecs.map((sp) => sp.next()));

    for (const sp of extraSpecs) {
      for (let i = 0; i < 5; i++) sp.ws.send(JSON.stringify({ t: 'sync' }));
    }
    await new Promise((r) => setTimeout(r, 10));

    s0.ws.send(JSON.stringify({ t: 'move', move: { kind: 'ok' }, clientMoveId: 'legit-move-3' }));
    const s0Seq3 = await s0.next();
    assert.equal(s0Seq3.t, 'frame', `expected seated player move to succeed under multi-spectator burst, got: ${JSON.stringify(s0Seq3)}`);
    assert.equal(s0Seq3.frame.seq, 3);

    for (const c of [s0, spec1, spec2, ...extraSpecs]) c.ws.close();
  } finally {
    await mf.dispose();
  }
});

test('one flooding spectator hitting its rate limit does not rate-limit an independent spectator', async () => {
  const { mf, initTable, connect } = await startRoomHarness();
  try {
    await initTable('t-rate', ['s0', 's1']);
    const floodSpec = await connect('t-rate', null);
    const victimSpec = await connect('t-rate', null);

    assert.equal((await floodSpec.next()).t, 'frame');
    assert.equal((await victimSpec.next()).t, 'frame');

    // Flood invalid JSON frames from floodSpec past the per-socket spectator rate limit.
    for (let i = 0; i < 260; i++) {
      floodSpec.ws.send('{');
    }

    // Confirm floodSpec actually hits its own rate limit.
    let sawRateLimit = false;
    for (let i = 0; i < 30; i++) {
      const msg = await floodSpec.next();
      if (msg.t === 'error' && /Too many messages/i.test(msg.error)) {
        sawRateLimit = true;
        break;
      }
    }
    assert.ok(sawRateLimit, 'floodSpec should hit its own per-connection rate limit');

    // Independent victimSpec must still be able to sync normally.
    victimSpec.ws.send(JSON.stringify({ t: 'sync' }));
    const victimReply = await victimSpec.next();
    assert.equal(victimReply.t, 'frame', `expected victimSpec to receive frame, got: ${JSON.stringify(victimReply)}`);
    assert.equal(victimReply.frame.seq, 0);

    floodSpec.ws.close();
    victimSpec.ws.close();
  } finally {
    await mf.dispose();
  }
});

test('non-sync spectator messages are rejected before queueing without calling sandbox', async () => {
  const { mf, control, initTable, connect } = await startRoomHarness();
  try {
    await initTable('t-filter', ['s0', 's1']);
    const spec = await connect('t-filter', null);
    assert.equal((await spec.next()).t, 'frame');

    control.resetMetrics();

    spec.ws.send(JSON.stringify({ t: 'move', move: { kind: 'ok' }, clientMoveId: 'cm-1' }));
    const moveErr = await spec.next();
    assert.equal(moveErr.t, 'error');
    assert.match(moveErr.error, /Spectators cannot make moves or undo/);
    assert.equal(moveErr.clientMoveId, 'cm-1');

    spec.ws.send(JSON.stringify({ t: 'undo' }));
    const undoErr = await spec.next();
    assert.equal(undoErr.t, 'error');
    assert.match(undoErr.error, /Spectators cannot make moves or undo/);

    spec.ws.send(JSON.stringify({ t: 'chat', text: 'hello', clientMessageId: 'c1' }));
    const chatErr = await spec.next();
    assert.equal(chatErr.t, 'error');
    assert.match(chatErr.error, /Spectators cannot make moves or undo/);

    assert.equal(control.viewCalls.length, 0, 'disallowed spectator messages should not invoke view');
    assert.equal(control.applyCalls, 0, 'disallowed spectator messages should not invoke apply');

    spec.ws.close();
  } finally {
    await mf.dispose();
  }
});

test('public frame cache serves spectator sync without extra view calls and invalidates on commit, seatname, and revoke', async () => {
  const { mf, control, initTable, connect } = await startRoomHarness();
  try {
    await initTable('t-cache', ['s0', 's1']);
    const s0 = await connect('t-cache', 's0');
    const spec = await connect('t-cache', null);

    assert.equal((await s0.next()).t, 'frame');
    const initSpecFrame = await spec.next();
    assert.equal(initSpecFrame.t, 'frame');
    assert.equal(initSpecFrame.frame.seq, 0);

    // Syncing again should hit the cached public frame with zero additional view calls.
    control.resetMetrics();
    spec.ws.send(JSON.stringify({ t: 'sync' }));
    const cachedFrame = await spec.next();
    assert.equal(cachedFrame.t, 'frame');
    assert.equal(cachedFrame.frame.seq, 0);
    assert.equal((await spec.next()).t, 'chat-history');
    assert.equal(control.viewCalls.length, 0, 'cached spectator sync should not invoke sandbox view');

    // Seatname change must invalidate cache and reflect new nickname.
    const nameRes = await mf.dispatchFetch('http://room/room/t-cache/seatname', {
      method: 'POST',
      headers: { 'x-bgc-key': KEY, 'content-type': 'application/json' },
      body: JSON.stringify({ seat: 's0', nickname: 'Ada' }),
    });
    assert.equal(nameRes.status, 200);
    await s0.next();
    const renamedBroadcast = await spec.next();
    assert.equal(renamedBroadcast.t, 'frame');
    assert.equal(renamedBroadcast.frame.seatNames?.s0, 'Ada');

    spec.ws.send(JSON.stringify({ t: 'sync' }));
    const syncedAfterRename = await spec.next();
    assert.equal(syncedAfterRename.t, 'frame');
    assert.equal(syncedAfterRename.frame.seatNames?.s0, 'Ada');
    assert.equal((await spec.next()).t, 'chat-history');

    // Player move (commit) must invalidate cache so spectator sync sees seq 1.
    s0.ws.send(JSON.stringify({ t: 'move', move: { kind: 'ok' }, clientMoveId: 'm-1' }));
    await s0.next();
    const movedBroadcast = await spec.next();
    assert.equal(movedBroadcast.t, 'frame');
    assert.equal(movedBroadcast.frame.seq, 1);

    spec.ws.send(JSON.stringify({ t: 'sync' }));
    const syncedAfterMove = await spec.next();
    assert.equal(syncedAfterMove.t, 'frame');
    assert.equal(syncedAfterMove.frame.seq, 1);
    assert.equal((await spec.next()).t, 'chat-history');

    // Revoke must invalidate cache and notify spectators.
    const revRes = await mf.dispatchFetch('http://room/room/t-cache/revoke', {
      method: 'POST',
      headers: { 'x-bgc-key': KEY, 'content-type': 'application/json' },
      body: JSON.stringify({ reason: 'withdrawn' }),
    });
    assert.equal(revRes.status, 200);
    const revMsg = await spec.next();
    assert.equal(revMsg.t, 'revoked');
    assert.equal(revMsg.reason, 'withdrawn');

    s0.ws.close();
    spec.ws.close();
  } finally {
    await mf.dispose();
  }
});

test('per-room spectator connection cap rejects excess spectators with 429 without blocking seated players', async () => {
  const { mf, initTable, rawConnect, connect } = await startRoomHarness();
  try {
    await initTable('t-cap', ['s0', 's1']);

    // Connect 32 spectators (the per-room cap).
    const spectators = [];
    for (let i = 0; i < 32; i++) {
      const sp = await connect('t-cap', null);
      assert.equal((await sp.next()).t, 'frame');
      spectators.push(sp);
    }

    // 33rd spectator must be rejected with HTTP 429.
    const rejected = await rawConnect('t-cap', null);
    assert.equal(rejected.status, 429);

    // Seated player connection must still succeed with 101.
    const s0 = await connect('t-cap', 's0');
    assert.equal((await s0.next()).t, 'frame');

    // Closing one spectator frees a slot for a new spectator.
    spectators.pop()!.ws.close(1000, 'done');
    await new Promise((r) => setTimeout(r, 20));
    const replacement = await connect('t-cap', null);
    assert.equal((await replacement.next()).t, 'frame');

    s0.ws.close();
    replacement.ws.close();
    for (const sp of spectators) sp.ws.close();
  } finally {
    await mf.dispose();
  }
});

const spectate = async (mf: Miniflare, tableId: string, afterSeq?: number) => {
  const res = await mf.dispatchFetch(`http://room/room/${tableId}/spectate${afterSeq === undefined ? '' : `?afterSeq=${afterSeq}`}`, { headers: { 'x-bgc-key': KEY } });
  return { status: res.status, body: (await res.json()) as any };
};

test('a burst of public frames over HTTP shares one view and leaves the queue to players', async () => {
  const { mf, control, initTable, connect } = await startRoomHarness();
  try {
    assert.equal((await spectate(mf, 't-none')).status, 404);
    await initTable('t-http', ['s0', 's1']);
    const s0 = await connect('t-http', 's0');
    await s0.next();
    control.resetMetrics();
    control.viewDelayMs = 40;
    const reads = Promise.all(Array.from({ length: 60 }, () => spectate(mf, 't-http')));
    await new Promise((r) => setTimeout(r, 15));
    s0.ws.send(JSON.stringify({ t: 'move', move: { kind: 'ok' }, clientMoveId: 'm1' }));
    const reply = await s0.nextOfType('frame');
    assert.equal(reply.frame.seq, 1);
    for (const r of await reads) assert.equal(r.status, 200);
    assert.ok(control.viewCalls.filter((v) => v.seat === null).length <= 2, 'one public view for each position');
    s0.ws.close();
  } finally {
    await mf.dispose();
  }
});

test('a reader whose entries an undo replaced gets the whole log again', async () => {
  const { mf, initTable, connect } = await startRoomHarness();
  try {
    await initTable('t-undo', ['s0', 's1']);
    const s0 = await connect('t-undo', 's0');
    await s0.next();
    const send = async (msg: object) => {
      s0.ws.send(JSON.stringify(msg));
      return (await s0.next()) as any;
    };
    await send({ t: 'move', move: { kind: 'ok' }, clientMoveId: 'a' });
    await send({ t: 'move', move: { kind: 'ok' }, clientMoveId: 'b' });
    const undone = await send({ t: 'undo' });
    assert.equal(undone.t, 'frame', JSON.stringify(undone));
    await send({ t: 'move', move: { kind: 'ok' }, clientMoveId: 'c' });
    await send({ t: 'move', move: { kind: 'ok' }, clientMoveId: 'd' });
    const whole = (await spectate(mf, 't-undo')).body;
    assert.deepEqual((await spectate(mf, 't-undo', 2)).body.log, whole.log, 'entry 2 may be the one that was undone');
    assert.deepEqual((await spectate(mf, 't-undo', 1)).body.log, whole.log.filter((e: any) => e.seq > 1), 'entry 1 still stands');
    s0.ws.close();
  } finally {
    await mf.dispose();
  }
});

test('a commit report the catalogue refuses is sent again before the next job', async () => {
  const { mf, control, initTable, connect } = await startRoomHarness();
  try {
    await initTable('t-report', ['s0', 's1']);
    const s0 = await connect('t-report', 's0');
    await s0.next();
    control.reports.length = 0;
    control.reportStatus = 500;
    s0.ws.send(JSON.stringify({ t: 'move', move: { kind: 'ok' }, clientMoveId: 'a' }));
    assert.equal((await s0.next()).frame.seq, 1, 'the move stands');
    assert.equal(control.reports.length, 1);
    control.reportStatus = 200;
    const log = () => mf.dispatchFetch('http://room/room/t-report/log', { headers: { 'x-bgc-key': KEY } });
    assert.equal((await log()).status, 200);
    assert.deepEqual(control.reports[1], control.reports[0]);
    await log();
    assert.equal(control.reports.length, 2, 'accepted once, it is not sent again');
    s0.ws.close();
  } finally {
    await mf.dispose();
  }
});
