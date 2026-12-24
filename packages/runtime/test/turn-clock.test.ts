// The turn alarm can fire while another room operation holds the queue. Its job runs after that operation
// commits and resets the clock, so it must not time out the turn that has only just started.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { resolve } from 'node:path';
import { build } from 'esbuild';
import { Miniflare, Response as MfResponse } from 'miniflare';
import { api, createTable, join, push, root, Seat, withStack } from '../../../checks/lib.ts';
import { LAPS } from '../../../checks/fixtures/relay/src/index.ts';

const workerEntry = resolve(import.meta.dirname, '../src/worker/index.ts');
const ROOM_KEY = 'turn-clock-test-key';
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

const timeouts = async (stack: Parameters<Parameters<typeof withStack>[0]>[0], tableId: string) =>
  (await api(stack, 'GET', `/api/v1/tables/${tableId}/log`)).body.log
    .filter((e: any) => e.events.some((ev: any) => ev.type === 'turn-timeout')).length;

test('an alarm queued behind a move does not time out the next turn', async () => {
  await withStack(async (stack) => {
    const { linkToken } = await push(stack, `${root}/checks/fixtures/relay`);
    const { tableId } = await createTable(stack, linkToken, 2, [1], { turnSeconds: 1 });
    const { token } = await join(stack, tableId, 'runner');
    const seat = new Seat(stack, tableId, token);
    const first = await seat.connect();
    const started = Date.now();
    seat.send({ t: 'move', move: 'go', clientMoveId: 'go' });
    await seat.frameAtLeast(first.seq + 1 + LAPS, 30_000);
    const held = Date.now() - started;
    assert.ok(held > 1200, `the bot laps held the room ${held} ms; raise LAPS so the 1 s alarm fires mid-move`);

    // The move reset the clock to a fresh second, so nothing may time out yet.
    await new Promise((r) => setTimeout(r, 300));
    assert.equal(await timeouts(stack, tableId), 0, 'a stale alarm timed out the turn that had just begun');

    // The fresh clock still fires.
    let fired = 0;
    for (let i = 0; i < 40 && !fired; i++) {
      await new Promise((r) => setTimeout(r, 250));
      fired = await timeouts(stack, tableId);
    }
    assert.ok(fired > 0, 'the reset turn clock fired');
    seat.close();
  });
});

test('MatchRoom attaches turnDeadlineMs and serverNowMs on timed tables and clears on completion', async () => {
  await withStack(async (stack) => {
    const { linkToken } = await push(stack, `${root}/packages/games/hex`);

    // 1. Timed table: WS and spectate frames include turnDeadlineMs and serverNowMs.
    const timed = await createTable(stack, linkToken, 2, [1], { turnSeconds: 120 });
    const { token } = await join(stack, timed.tableId, 'alice');
    const seat = new Seat(stack, timed.tableId, token);
    const before = Date.now();
    const frame = await seat.connect();
    assert.equal(typeof frame.serverNowMs, 'number', 'WS frame includes serverNowMs');
    assert.equal(typeof frame.turnDeadlineMs, 'number', 'WS frame includes turnDeadlineMs');
    const rem = frame.turnDeadlineMs! - frame.serverNowMs!;
    assert.ok(rem > 100_000 && rem <= 120_500, `remaining time ${rem}ms is within expected 120s window`);
    assert.ok(Math.abs(frame.serverNowMs! - before) < 10_000, 'serverNowMs is close to current time');

    const pub = await api(stack, 'GET', `/api/v1/tables/${timed.tableId}/public-frame`);
    assert.equal(pub.status, 200);
    assert.equal(typeof pub.body.serverNowMs, 'number', 'spectate frame includes serverNowMs');
    assert.equal(pub.body.turnDeadlineMs, frame.turnDeadlineMs, 'spectate frame shares the same turnDeadlineMs');

    // Making a move resets turnDeadlineMs forward.
    await new Promise((r) => setTimeout(r, 30));
    const move = frame.legalMoves[0];
    seat.send({ t: 'move', move, clientMoveId: 'm1' });
    const next = await seat.frameAtLeast(frame.seq + 2); // the bot's move, which makes it this seat's turn again
    assert.equal(typeof next.turnDeadlineMs, 'number');
    assert.ok(next.turnDeadlineMs! >= frame.turnDeadlineMs!, 'turnDeadlineMs advances on new turn');
    seat.close();

    // 2. Untimed table: serverNowMs and turnDeadlineMs are omitted so untimed frames stay deterministic.
    const untimed = await createTable(stack, linkToken, 2, [1]);
    const uJoin = await join(stack, untimed.tableId, 'bob');
    const uSeat = new Seat(stack, untimed.tableId, uJoin.token);
    const uFrame = await uSeat.connect();
    assert.equal(uFrame.serverNowMs, undefined, 'untimed table omits serverNowMs');
    assert.equal(uFrame.turnDeadlineMs, undefined, 'untimed table omits turnDeadlineMs');
    uSeat.close();
  });
});

async function startStubRoom(
  tableId: string,
  sandbox: (op: string, args: any) => { value?: unknown; error?: string; status?: number },
  onTelemetry?: () => void,
) {
  const mf = new Miniflare({
    modules: true,
    script: await bundleWorker(),
    compatibilityDate: '2026-07-01',
    durableObjects: { ROOMS: { className: 'MatchRoom', useSQLite: true } },
    bindings: { INTERNAL_KEY: ROOM_KEY },
    serviceBindings: {
      async SANDBOX(req: any) {
        const { op, args } = await req.json();
        const res = sandbox(op, JSON.parse(args));
        return res.error
          ? new MfResponse(JSON.stringify({ error: res.error }), { status: res.status ?? 422 })
          : new MfResponse(JSON.stringify({ value: JSON.stringify(res.value) }));
      },
      async TELEMETRY(req: any) {
        if (new URL(req.url).pathname === '/commit') onTelemetry?.();
        return new MfResponse('{}');
      },
    },
  });
  await mf.ready;
  const roomFetch = (op: string, body?: unknown) =>
    mf.dispatchFetch(`http://room/room/${tableId}/${op}`, {
      method: body !== undefined ? 'POST' : 'GET',
      headers: { 'x-bgc-key': ROOM_KEY, 'content-type': 'application/json' },
      body: body !== undefined ? JSON.stringify(body) : undefined,
    });
  /** Names both seats: a table for two people starts once both have joined. */
  const joinBoth = async () => {
    for (const seat of ['s0', 's1']) assert.equal((await roomFetch('seatname', { seat, nickname: seat })).status, 200);
  };
  return { mf, roomFetch, joinBoth };
}

test('rejected multi-seat ballot preserves timedOutSeats and valid ballot clears them', async () => {
  let rejectSeat: string | null = null;
  const active = (s: { seats: string[]; voted: string[] }) => s.seats.filter((seat) => !s.voted.includes(seat));
  const { mf, roomFetch, joinBoth } = await startStubRoom('ballot-timeouts', (op, args) => {
    if (op === 'setup') return { value: { round: 1, voted: [], seats: args.seats } };
    if (op === 'status') return { value: { activeSeats: active(args.state), outcome: null } };
    if (op === 'bot') return { value: { vote: 'yes' } };
    if (op === 'apply') {
      if (rejectSeat && args.seat === rejectSeat) return { value: { ok: false, error: `rejected ${args.seat}` } };
      const voted = [...args.state.voted, args.seat];
      const next = voted.length >= args.state.seats.length ? { ...args.state, round: args.state.round + 1, voted: [] } : { ...args.state, voted };
      return { value: { ok: true, state: next, events: [{ type: 'voted', seat: args.seat }] } };
    }
    if (op === 'view') {
      return {
        value: {
          activeSeats: active(args.state),
          view: { round: args.state.round, voted: args.state.voted },
          legalMoves: [{ vote: 'yes' }],
          tableBallot: { title: 'Round vote', choices: [{ label: 'Yes', move: { vote: 'yes' } }] },
          outcome: null,
        },
      };
    }
    return { error: `unsupported op ${op}` };
  });

  try {
    assert.equal((await roomFetch('init', { version: 'ballot@1.0.0', seats: ['s0', 's1'], bots: [], seed: 'seed-b', turnSeconds: 1 })).status, 200);
    await joinBoth();

    let frame: any = null;
    for (let i = 0; i < 40; i++) {
      frame = await (await roomFetch('spectate')).json();
      if (frame.seq >= 2 && frame.timedOutSeats?.length === 2) break;
      await new Promise((r) => setTimeout(r, 100));
    }
    assert.equal(frame.seq, 2);
    assert.deepEqual(frame.timedOutSeats, ['s0', 's1']);
    assert.ok(frame.tableBallot?.key);

    // Invalid choice for s1 returns HTTP 400 and must NOT clear s0's timeout.
    const badChoice = await roomFetch('ballot', { key: frame.tableBallot.key, entries: [{ seat: 's0', choice: 0 }, { seat: 's1', choice: 99 }] });
    assert.equal(badChoice.status, 400);
    const after400 = (await (await roomFetch('spectate')).json()) as any;
    assert.equal(after400.seq, 2);
    assert.deepEqual(after400.timedOutSeats, ['s0', 's1']);

    // Rules rejection for s1 returns HTTP 409 and must NOT clear s0's timeout.
    rejectSeat = 's1';
    const badMove = await roomFetch('ballot', { key: frame.tableBallot.key, entries: [{ seat: 's0', choice: 0 }, { seat: 's1', choice: 0 }] });
    assert.equal(badMove.status, 409);
    const after409 = (await (await roomFetch('spectate')).json()) as any;
    assert.equal(after409.seq, 2);
    assert.deepEqual(after409.timedOutSeats, ['s0', 's1']);

    // Valid multi-seat ballot commits atomically and clears both timeouts.
    rejectSeat = null;
    const okBallot = await roomFetch('ballot', { key: frame.tableBallot.key, entries: [{ seat: 's0', choice: 0 }, { seat: 's1', choice: 0 }] });
    assert.equal(okBallot.status, 200);
    const afterOk = (await (await roomFetch('spectate')).json()) as any;
    assert.equal(afterOk.seq, 4);
    assert.equal(afterOk.timedOutSeats, undefined);
  } finally {
    await mf.dispose();
  }
});

test('throwing botMove in alarm skips timeout and telemetry commit, then reschedules clock to recover', async () => {
  let botCalls = 0;
  let telemetryCommits = 0;
  const active = (s: { turn: number; seats: string[] }) => [s.seats[s.turn % s.seats.length]];
  const { mf, roomFetch, joinBoth } = await startStubRoom(
    'alarm-recover',
    (op, args) => {
      if (op === 'setup') return { value: { turn: 0, seats: args.seats } };
      if (op === 'status') return { value: { activeSeats: active(args.state), outcome: null } };
      if (op === 'bot') return ++botCalls === 1 ? { error: 'transient bot error' } : { value: { kind: 'auto' } };
      if (op === 'apply') return { value: { ok: true, state: { ...args.state, turn: args.state.turn + 1 }, events: [{ type: 'step', seat: args.seat }] } };
      if (op === 'view') return { value: { activeSeats: active(args.state), view: { turn: args.state.turn }, legalMoves: [{ kind: 'auto' }], outcome: null } };
      return { error: `unsupported op ${op}` };
    },
    () => { telemetryCommits++; },
  );

  try {
    assert.equal((await roomFetch('init', { version: 'alarm@1.0.0', seats: ['s0', 's1'], bots: [], seed: 'seed-a', turnSeconds: 1 })).status, 200);
    await joinBoth();
    telemetryCommits = 0;

    const initial = (await (await roomFetch('spectate')).json()) as any;
    assert.equal(initial.seq, 0);
    assert.equal(typeof initial.turnDeadlineMs, 'number');

    for (let i = 0; i < 40 && botCalls < 1; i++) await new Promise((r) => setTimeout(r, 100));
    assert.equal(botCalls, 1, 'first alarm should attempt botMove');
    let afterFail: any = null;
    for (let i = 0; i < 20; i++) {
      afterFail = await (await roomFetch('spectate')).json();
      if (afterFail.turnDeadlineMs > initial.turnDeadlineMs) break;
      await new Promise((r) => setTimeout(r, 50));
    }
    assert.equal(afterFail.seq, 0, 'failed alarm must not advance seq');
    assert.equal(afterFail.timedOutSeats, undefined, 'failed alarm must not record a timeout');
    assert.equal(telemetryCommits, 0, 'failed alarm must not record a phantom telemetry commit');
    assert.ok(afterFail.turnDeadlineMs > initial.turnDeadlineMs, 'failed alarm must refresh turnDeadlineMs');

    let recovered: any = null;
    for (let i = 0; i < 40; i++) {
      recovered = await (await roomFetch('spectate')).json();
      if (recovered.seq >= 1) break;
      await new Promise((r) => setTimeout(r, 100));
    }
    assert.ok(botCalls >= 2, 'rescheduled alarm should retry botMove');
    assert.equal(recovered.seq, 1, 'rescheduled alarm should commit the timeout move');
    assert.deepEqual(recovered.timedOutSeats, ['s0'], 'recovered alarm should record timeout for s0');
    assert.equal(telemetryCommits, 1, 'recovered alarm should report exactly one commit to telemetry');
  } finally {
    await mf.dispose();
  }
});

test('the clock also restarts a table where only bots are due', async () => {
  let botWorks = false;
  const active = (s: { turn: number; seats: string[] }) => [s.seats[s.turn % s.seats.length]];
  const { mf, roomFetch } = await startStubRoom('alarm-bots', (op, args) => {
    if (op === 'setup') return { value: { turn: 0, seats: args.seats } };
    if (op === 'status') return { value: { activeSeats: active(args.state), outcome: null } };
    if (op === 'bot') return botWorks ? { value: { kind: 'auto' } } : { error: 'transient bot error' };
    if (op === 'apply') return { value: { ok: true, state: { ...args.state, turn: args.state.turn + 1 }, events: [{ type: 'step', seat: args.seat }] } };
    if (op === 'view') return { value: { activeSeats: active(args.state), view: { turn: args.state.turn }, legalMoves: [{ kind: 'auto' }], outcome: null } };
    return { error: `unsupported op ${op}` };
  }, () => {});
  try {
    assert.equal((await roomFetch('init', { version: 'alarm@1.0.0', seats: ['s0', 's1'], bots: ['s0'], seed: 'seed-b', turnSeconds: 1 })).status, 200);
    const stalled = (await (await roomFetch('spectate')).json()) as any;
    assert.deepEqual([stalled.seq, stalled.activeSeats], [0, ['s0']]);
    botWorks = true;
    let frame = stalled;
    for (let i = 0; i < 60 && frame.seq < 1; i++) {
      await new Promise((r) => setTimeout(r, 50));
      frame = await (await roomFetch('spectate')).json();
    }
    assert.deepEqual([frame.seq, frame.activeSeats, frame.timedOutSeats], [1, ['s1'], undefined]);
  } finally {
    await mf.dispose();
  }
});
