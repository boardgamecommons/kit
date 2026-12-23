import { test } from 'node:test';
import assert from 'node:assert/strict';
import { resolve } from 'node:path';
import { build } from 'esbuild';
import { Miniflare, Response as MfResponse } from 'miniflare';
import { callGame, stateHash, type Game, type Json, type SeatId } from '@boardgamecommons/core';

type RpcRecord = { op: string; hash: string; seat?: SeatId | null };

// Minimal game supporting human turns, bot chains, simultaneous tabletop ballots, and turn timeouts.
type S = { phase: 'play' | 'ballot' | 'done'; turn: number; seats: SeatId[]; voted: Record<SeatId, string>; score: number };
type M = { kind: 'step' } | { kind: 'open-ballot' } | { kind: 'vote'; choice: 'yes' | 'no' };

const fixture: Game<S, M, any> = {
  id: 'rpc-fixture',
  name: 'RPC Fixture',
  minSeats: 2,
  maxSeats: 4,
  setup: ({ seats }) => ({ phase: 'play', turn: 0, seats: [...seats], voted: {}, score: 0 }),
  activeSeats(s) {
    if (s.phase === 'done') return [];
    if (s.phase === 'ballot') return s.seats.filter((seat) => !(seat in s.voted));
    return [s.seats[s.turn % s.seats.length]];
  },
  getLegalMoves(s, seat) {
    if (!this.activeSeats(s).includes(seat)) return [];
    if (s.phase === 'ballot') return [{ kind: 'vote', choice: 'yes' }, { kind: 'vote', choice: 'no' }];
    return [{ kind: 'step' }, { kind: 'open-ballot' }];
  },
  applyMove(s, seat, m) {
    if (m?.kind === 'open-ballot' && s.phase === 'play') {
      return { ok: true, state: { ...s, phase: 'ballot', voted: {} }, events: [{ type: 'ballot-opened', seat }] };
    }
    if (m?.kind === 'vote' && s.phase === 'ballot') {
      const voted = { ...s.voted, [seat]: m.choice };
      const allVoted = s.seats.every((id) => id in voted);
      return {
        ok: true,
        state: { ...s, phase: allVoted ? 'play' : 'ballot', turn: allVoted ? s.turn + 1 : s.turn, voted },
        events: [{ type: 'voted', seat }],
      };
    }
    if (m?.kind === 'step' && s.phase === 'play') {
      const score = s.score + 1;
      const done = score >= 12;
      return {
        ok: true,
        state: { ...s, phase: done ? 'done' : 'play', turn: s.turn + 1, score },
        events: [{ type: 'stepped', seat }],
      };
    }
    return { ok: false, error: 'Illegal move.' };
  },
  projectView: (s) => ({ phase: s.phase, turn: s.turn, score: s.score }),
  tableBallot: (s) => s.phase === 'ballot'
    ? { title: 'Vote', choices: [{ label: 'Yes', move: { kind: 'vote', choice: 'yes' } }, { label: 'No', move: { kind: 'vote', choice: 'no' } }] }
    : null,
  computeBotMove: (s) => (s.phase === 'ballot' ? { kind: 'vote', choice: 'yes' } : { kind: 'step' }),
  handleAbandon: (s) => s,
  outcome: (s) => (s.phase === 'done' ? { winners: [s.seats[0]] } : null),
};

function duplicateCounts(records: RpcRecord[]) {
  const seenStatus = new Set<string>();
  const seenView = new Set<string>();
  let statusDups = 0;
  let viewDups = 0;
  for (const r of records) {
    if (r.op === 'status') {
      if (seenStatus.has(r.hash)) statusDups++;
      else seenStatus.add(r.hash);
    } else if (r.op === 'view') {
      const k = `${r.hash}:${r.seat ?? 'null'}`;
      if (seenView.has(k)) viewDups++;
      else seenView.add(k);
    }
  }
  return { statusDups, viewDups };
}

test('MatchRoom makes zero same-state duplicate status and view RPCs across moves, bot chains, ballots, and timeouts', async () => {
  const bundled = await build({
    entryPoints: [resolve(import.meta.dirname, '../src/worker/index.ts')],
    bundle: true,
    write: false,
    format: 'esm',
    platform: 'browser',
    target: 'es2022',
    external: ['cloudflare:workers'],
    logLevel: 'silent',
  });
  const records: RpcRecord[] = [];
  let failView: { seat: SeatId; turn: number } | null = null;
  const key = 'room-rpc-test-key';
  const mf = new Miniflare({
    modules: true,
    script: bundled.outputFiles[0].text,
    compatibilityDate: '2026-07-01',
    durableObjects: { ROOMS: { className: 'MatchRoom', useSQLite: true } },
    bindings: { INTERNAL_KEY: key },
    serviceBindings: {
      async SANDBOX(req: any) {
        const { op, args } = await req.json();
        const parsed = JSON.parse(args);
        if (parsed.state !== undefined) records.push({ op, hash: stateHash(parsed.state as Json), seat: parsed.seat });
        if (op === 'view' && parsed.seat === failView?.seat && parsed.state.turn === failView?.turn) return new MfResponse(JSON.stringify({ error: 'no view' }), { status: 422 });
        const value = JSON.stringify(callGame(fixture as unknown as Game, op, parsed));
        return new MfResponse(JSON.stringify({ value }));
      },
      async TELEMETRY() {
        return new MfResponse(JSON.stringify({ ok: true }));
      },
    },
  });

  const roomFetch = (tableId: string, op: string, body?: unknown) =>
    mf.dispatchFetch(`http://room/room/${tableId}/${op}`, {
      method: body !== undefined ? 'POST' : 'GET',
      headers: { 'x-bgc-key': key, 'content-type': 'application/json' },
      body: body !== undefined ? JSON.stringify(body) : undefined,
    });

  const openWs = async (tableId: string, seat: SeatId) => {
    const res = await mf.dispatchFetch(`http://room/room/${tableId}/ws`, {
      headers: { 'x-bgc-key': key, 'x-bgc-seat': seat, upgrade: 'websocket' },
    });
    const ws = res.webSocket!;
    ws.accept();
    const inbox: any[] = [];
    const waiters: ((m: any) => void)[] = [];
    ws.addEventListener('message', (e: any) => {
      const m = JSON.parse(String(e.data));
      if (waiters.length) waiters.shift()!(m);
      else inbox.push(m);
    });
    const next = () => new Promise<any>((r) => (inbox.length ? r(inbox.shift()) : waiters.push(r)));
    return { ws, next };
  };

  try {
    // 1. Human move followed by a 3-bot chain (s0 human, s1..s3 bots)
    const seats4 = ['s0', 's1', 's2', 's3'];
    await roomFetch('chain', 'init', { version: 'rpc@0.1.0', seats: seats4, bots: ['s1', 's2', 's3'], seed: 'seed-chain' });
    const conn = await openWs('chain', 's0');
    const f0 = (await conn.next()).frame;
    assert.equal(f0.seq, 0);

    records.length = 0;
    conn.ws.send(JSON.stringify({ t: 'move', move: { kind: 'step' }, clientMoveId: 'm1' }));
    const seqs: number[] = [];
    while (seqs.at(-1) !== 4) seqs.push((await conn.next()).frame.seq);
    assert.deepEqual(seqs, [1, 2, 3, 4], 'human move + 3 bot moves, a frame each');
    assert.deepEqual(duplicateCounts(records), { statusDups: 0, viewDups: 0 });
    // Each step is projected once for each seat somebody watches from, and never for a bot's.
    assert.deepEqual(records.filter((r) => r.op === 'view').map((r) => r.seat), ['s0', 's0', 's0', 's0']);
    conn.ws.close();

    // The same run with nobody connected projects nothing.
    await roomFetch('empty', 'init', { version: 'rpc@0.1.0', seats: seats4, bots: ['s2', 's3'], seed: 'seed-empty' });
    for (const seat of ['s0', 's1']) await roomFetch('empty', 'seatname', { seat, nickname: seat });
    records.length = 0;
    assert.equal((await roomFetch('empty', 'abandon', { seat: 's0' })).status, 200);
    assert.ok(records.some((r) => r.op === 'bot'), 'a bot moved');
    assert.deepEqual(records.filter((r) => r.op === 'view'), []);

    // A view that fails for one seat costs that seat one frame, and the other none.
    await roomFetch('partial', 'init', { version: 'rpc@0.1.0', seats: seats4, bots: ['s2', 's3'], seed: 'seed-partial' });
    for (const seat of ['s0', 's1']) await roomFetch('partial', 'seatname', { seat, nickname: seat });
    const [p0, p1] = [await openWs('partial', 's0'), await openWs('partial', 's1')];
    const steps = async (conn: typeof p0) => {
      const seen: number[][] = [];
      for (;;) {
        const m = await conn.next();
        if (m.logFromSeq !== undefined) seen.push([m.logFromSeq, m.frame.seq]);
        if (m.frame.seq === 4) return seen;
      }
    };
    failView = { seat: 's0', turn: 3 };
    p0.ws.send(JSON.stringify({ t: 'move', move: { kind: 'step' }, clientMoveId: 'p1' }));
    while ((await p1.next()).frame.seq < 1);
    p1.ws.send(JSON.stringify({ t: 'move', move: { kind: 'step' }, clientMoveId: 'p2' }));
    assert.deepEqual(await steps(p1), [[1, 2], [2, 3], [3, 4]]);
    assert.deepEqual(await steps(p0), [[0, 1], [1, 2], [3, 4]], 's0 sees the gap and syncs');
    failView = null;
    p0.ws.close();
    p1.ws.close();

    // 2. Tabletop ballot with 4 human seats
    await roomFetch('ballot', 'init', { version: 'rpc@0.1.0', seats: seats4, bots: [], seed: 'seed-ballot' });
    for (const seat of seats4) await roomFetch('ballot', 'seatname', { seat, nickname: seat });
    const bConn = await openWs('ballot', 's0');
    await bConn.next();
    bConn.ws.send(JSON.stringify({ t: 'move', move: { kind: 'open-ballot' }, clientMoveId: 'b0' }));
    await bConn.next();
    const spec = await (await roomFetch('ballot', 'spectate')).json() as any;
    assert.ok(spec.tableBallot?.key);

    records.length = 0;
    const ballotRes = await roomFetch('ballot', 'ballot', {
      key: spec.tableBallot.key,
      entries: seats4.map((seat) => ({ seat, choice: 0 })),
    });
    assert.equal(ballotRes.status, 200);
    assert.equal((await ballotRes.json() as any).seq, 5);
    assert.deepEqual(duplicateCounts(records), { statusDups: 0, viewDups: 0 });
    bConn.ws.close();

    // 3. 1-seat turn timeout via MatchRoom.alarm
    await roomFetch('timeout', 'init', { version: 'rpc@0.1.0', seats: ['s0', 's1'], bots: [], seed: 'seed-timeout', turnSeconds: 1 });
    for (const seat of ['s0', 's1']) await roomFetch('timeout', 'seatname', { seat, nickname: seat });
    records.length = 0;
    for (let i = 0; i < 40; i++) {
      await new Promise((r) => setTimeout(r, 100));
      if (records.some((r) => r.op === 'apply')) {
        await new Promise((r) => setTimeout(r, 100));
        break;
      }
    }
    const log = await (await roomFetch('timeout', 'log')).json() as any;
    assert.equal(log.log.length, 1);
    assert.ok(log.log[0].events.some((e: any) => e.type === 'turn-timeout'));
    assert.deepEqual(duplicateCounts(records), { statusDups: 0, viewDups: 0 });
  } finally {
    await mf.dispose();
  }
});
