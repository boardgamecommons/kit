// Abandonment wiring: HTTP and WebSocket abandon paths invoke host.abandon, persist an abandon log entry,
// let bots take over, broadcast updated frames, survive restart, and replay deterministically.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { hostOf, replay, type Game } from '@boardgamecommons/core';
import { api, createTable, join, Seat, withStack } from '../../../checks/lib.ts';

type AS = { turn: number; seats: string[]; points: Record<string, number>; abandoned: string[] };

const abandonGame: Game<AS, 'step', AS> = {
  id: 'abandon-test',
  name: 'Abandon Test',
  minSeats: 2,
  maxSeats: 2,
  setup: ({ seats }) => ({ turn: 0, seats: [...seats], points: { s0: 0, s1: 0 }, abandoned: [] }),
  activeSeats: (s) => (Object.values(s.points).some((p) => p >= 2) ? [] : [s.seats[s.turn % 2]]),
  getLegalMoves: () => ['step'],
  applyMove: (s, seat) => ({
    ok: true,
    state: { ...s, turn: s.turn + 1, points: { ...s.points, [seat]: s.points[seat] + 1 } },
    events: [{ type: 'stepped', seat }],
  }),
  projectView: (s) => s,
  computeBotMove: () => 'step',
  handleAbandon: (s, seat) => ({ ...s, abandoned: [...s.abandoned, seat] }),
  outcome: (s) => (Object.values(s.points).some((p) => p >= 2) ? { winners: Object.keys(s.points).filter((k) => s.points[k] >= 2) } : null),
};

const ABANDON_RULES = `
globalThis.__bgc = (op, raw) => {
  const a = JSON.parse(raw);
  const done = (s) => Object.values(s.points).some((p) => p >= 2);
  const status = (s) => ({
    activeSeats: done(s) ? [] : [s.seats[s.turn % 2]],
    outcome: done(s) ? { winners: Object.keys(s.points).filter((k) => s.points[k] >= 2) } : null,
  });
  switch (op) {
    case 'setup':
      return JSON.stringify({ turn: 0, seats: [...a.seats], points: { s0: 0, s1: 0 }, abandoned: [] });
    case 'status':
      return JSON.stringify(status(a.state));
    case 'view': {
      const st = status(a.state);
      return JSON.stringify({ ...st, view: a.state, legalMoves: a.seat !== null && st.activeSeats.includes(a.seat) ? ['step'] : [] });
    }
    case 'apply': {
      const s = a.state;
      return JSON.stringify({
        ok: true,
        legal: true,
        state: { ...s, turn: s.turn + 1, points: { ...s.points, [a.seat]: s.points[a.seat] + 1 } },
        events: [{ type: 'stepped', seat: a.seat }],
      });
    }
    case 'bot':
      return JSON.stringify('step');
    case 'abandon':
      return JSON.stringify({ ...a.state, abandoned: [...a.state.abandoned, a.seat] });
    case 'secrets':
      return JSON.stringify([]);
    case 'secretAudiences':
      return JSON.stringify({});
  }
  throw new Error('unknown op ' + op);
};
`;

const MANIFEST = {
  id: 'abandon-test',
  name: 'Abandon Test',
  version: '1.0.0',
  minSeats: 2,
  maxSeats: 2,
  ai: { code: 'none', rules: 'none', art: 'none', text: 'none', audio: 'none' },
  licence: 'MIT',
  assetLicences: [],
};

test('HTTP and WebSocket abandon persist abandon entries, hand over to bots, and match replay finalHash', async () => {
  await withStack(async (stack) => {
    const pub = await api(stack, 'POST', '/api/v1/publish', {
      manifest: MANIFEST,
      files: { 'rules.js': Buffer.from(ABANDON_RULES).toString('base64') },
    });
    assert.equal(pub.status, 200, JSON.stringify(pub.body));

    // 1. Test HTTP abandon endpoint (POST /api/v1/tables/:id/abandon) + restart persistence + replay hash.
    const { tableId } = await createTable(stack, pub.body.linkToken, 2, []);
    const s0Join = await join(stack, tableId, 'alice');
    const s1Join = await join(stack, tableId, 'bob');
    const s0 = new Seat(stack, tableId, s0Join.token);
    const s1 = new Seat(stack, tableId, s1Join.token);
    await s0.connect();
    await s1.connect();

    // Unauthorised token is refused.
    const bad = await api(stack, 'POST', `/api/v1/tables/${tableId}/abandon`, { token: 'wrong' });
    assert.equal(bad.status, 403);

    // s0 abandons via HTTP on their turn -> host.abandon runs, bot takes over s0, s0's socket is revoked/closed, and s1 is now active.
    const s0Revoked = s0.next((m) => m.t === 'revoked');
    const s0Closed = new Promise<number>((resolve) => s0.ws.addEventListener('close', (e) => resolve(e.code), { once: true }));
    const ab = await api(stack, 'POST', `/api/v1/tables/${tableId}/abandon`, { token: s0Join.token });
    assert.equal(ab.status, 200);
    assert.equal((await s0Revoked).t, 'revoked');
    assert.equal(await s0Closed, 4410);
    const frameAfterAbandon = await s1.frameAtLeast(2);
    assert.deepEqual((frameAfterAbandon.view as AS).abandoned, ['s0']);
    assert.ok(frameAfterAbandon.bots.includes('s0'));
    assert.deepEqual(frameAfterAbandon.activeSeats, ['s1']);

    // Catalog reflects s0 as a bot and rejects further REST calls from s0's old token.
    const infoAfterAbandon = await api(stack, 'GET', `/api/v1/tables/${tableId}`);
    assert.equal(infoAfterAbandon.status, 200);
    assert.equal(infoAfterAbandon.body.seats[0].bot, true);
    assert.equal(infoAfterAbandon.body.seats[0].nickname, 'alice');
    assert.equal((await api(stack, 'POST', `/api/v1/tables/${tableId}/seats/s1/reissue`, { token: s0Join.token })).status, 403);
    assert.equal((await api(stack, 'POST', `/api/v1/tables/${tableId}/reclaim-token`, { token: s0Join.token })).status, 403);
    assert.equal((await api(stack, 'POST', `/api/v1/tables/${tableId}/reports`, { token: s0Join.token, category: 'other', note: 'probe' })).status, 403);

    s0.close();
    s1.close();

    // Restart stack to prove SQLite reload preserves the abandon action row and bots list.
    await stack.restart();
    const s1Again = new Seat(stack, tableId, s1Join.token);
    const reloaded = await s1Again.connect();
    assert.equal(reloaded.seq, 2);
    assert.deepEqual((reloaded.view as AS).abandoned, ['s0']);
    assert.ok(reloaded.bots.includes('s0'));

    // s1 moves, bot for s0 takes the winning step -> match ends.
    s1Again.send({ t: 'move', move: 'step', clientMoveId: 'm1' });
    const ended = await s1Again.frameAtLeast(4);
    assert.ok(ended.outcome);
    s1Again.close();

    // Verify /replay includes the abandon entry and replay() produces the exact finalHash.
    const replayRes = await api(stack, 'GET', `/api/v1/tables/${tableId}/replay`);
    assert.equal(replayRes.status, 200);
    assert.equal(replayRes.body.log[0].kind, 'abandon');
    assert.equal(replayRes.body.log[0].seat, 's0');
    const verified = await replay(hostOf(abandonGame as unknown as Game), replayRes.body, replayRes.body.log);
    assert.equal(verified.hash, replayRes.body.finalHash);

    // 2. Test WebSocket abandon path ({ t: 'abandon' }).
    const t2 = await createTable(stack, pub.body.linkToken, 2, []);
    const p0 = await join(stack, t2.tableId, 'carol');
    const p1 = await join(stack, t2.tableId, 'dave');
    const ws0 = new Seat(stack, t2.tableId, p0.token);
    const ws1 = new Seat(stack, t2.tableId, p1.token);
    await ws0.connect();
    await ws1.connect();
    ws0.send({ t: 'abandon' });
    const wsFrame = await ws1.frameAtLeast(2);
    assert.deepEqual((wsFrame.view as AS).abandoned, ['s0']);
    assert.ok(wsFrame.bots.includes('s0'));
    ws0.close();
    ws1.close();
  });
});
