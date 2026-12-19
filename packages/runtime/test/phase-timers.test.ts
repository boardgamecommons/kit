// Per-phase turn timers: games define turnSecondsFor/phaseKey to set or pause phase clocks and preserve
// the running deadline across partial simultaneous moves.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { api, createTable, join, Seat, withStack } from '../../../checks/lib.ts';

// A minimal 2-seat game: simultaneous 'vote' phase (1.2s clock) -> untimed 'discuss' phase (null clock) -> done.
const PHASED_RULES = `
globalThis.__bgc = (op, raw) => {
  const a = JSON.parse(raw);
  const status = (s) => ({
    activeSeats: s.phase === 'vote' ? ['s0', 's1'].filter((seat) => !s.voted.includes(seat)) : s.phase === 'discuss' ? ['s0'] : [],
    outcome: s.phase === 'done' ? { winners: ['s0'] } : null,
    turnSeconds: s.phase === 'vote' ? 1.2 : null,
    phaseKey: s.phase,
  });
  switch (op) {
    case 'setup':
      return JSON.stringify({ phase: 'vote', voted: [] });
    case 'status':
      return JSON.stringify(status(a.state));
    case 'view': {
      const st = status(a.state);
      const legalMoves = a.seat !== null && st.activeSeats.includes(a.seat) ? ['ok'] : [];
      return JSON.stringify({ ...st, view: a.state, legalMoves });
    }
    case 'apply': {
      const s = a.state;
      if (s.phase === 'vote') {
        const voted = [...s.voted, a.seat];
        const next = voted.length >= 2 ? { phase: 'discuss', voted } : { phase: 'vote', voted };
        return JSON.stringify({ ok: true, legal: true, state: next, events: [{ type: 'voted', seat: a.seat }] });
      }
      return JSON.stringify({ ok: true, legal: true, state: { ...s, phase: 'done' }, events: [{ type: 'finished', seat: a.seat }] });
    }
    case 'bot':
      return JSON.stringify('ok');
    case 'abandon':
      return JSON.stringify(a.state);
    case 'secrets':
      return JSON.stringify([]);
    case 'secretAudiences':
      return JSON.stringify({});
  }
  throw new Error('unknown op ' + op);
};
`;

const MANIFEST = {
  id: 'phased-timer-test',
  name: 'Phased Timer Test',
  version: '1.0.0',
  minSeats: 2,
  maxSeats: 2,
  ai: { code: 'none', rules: 'none', art: 'none', text: 'none', audio: 'none' },
  licence: 'MIT',
  assetLicences: [],
};

test('per-phase timers preserve deadlines across partial simultaneous moves and pause on null', async () => {
  await withStack(async (stack) => {
    const pub = await api(stack, 'POST', '/api/v1/publish', {
      manifest: MANIFEST,
      files: { 'rules.js': Buffer.from(PHASED_RULES).toString('base64') },
    });
    assert.equal(pub.status, 200, JSON.stringify(pub.body));

    // Table created WITHOUT static turnSeconds; the game's turnSecondsFor drives the clock.
    const startedAt = Date.now();
    const { tableId } = await createTable(stack, pub.body.linkToken, 2, []);
    const s0Join = await join(stack, tableId, 'alice');
    const s1Join = await join(stack, tableId, 'bob');
    const s0 = new Seat(stack, tableId, s0Join.token);
    const s1 = new Seat(stack, tableId, s1Join.token);
    const f0 = await s0.connect();
    await s1.connect();
    assert.equal(f0.seq, 0);

    // Wait 550ms into the 1.2s voting phase, then s0 submits a partial simultaneous move.
    await new Promise((r) => setTimeout(r, 550));
    s0.send({ t: 'move', move: 'ok', clientMoveId: 'v0' });
    const afterPartial = await s0.frameAtLeast(1);
    assert.deepEqual(afterPartial.activeSeats, ['s1']);

    // Because the alarm was preserved rather than reset to +1.2s, s1 should time out shortly (~650ms later, well under 1.1s after partial).
    const partialAt = Date.now();
    const afterTimeout = await s0.frameAtLeast(2, 5000);
    const elapsedSincePartial = Date.now() - partialAt;
    const elapsedTotal = Date.now() - startedAt;
    assert.equal((afterTimeout.view as any).phase, 'discuss');
    assert.ok(elapsedSincePartial < 1050, `alarm should have been preserved (took ${elapsedSincePartial}ms after partial move, total ${elapsedTotal}ms)`);

    // Verify timeout was logged for s1.
    const logRes = await api(stack, 'GET', `/api/v1/tables/${tableId}/log`);
    const timeouts = logRes.body.log.filter((e: any) => e.events.some((ev: any) => ev.type === 'turn-timeout'));
    assert.equal(timeouts.length, 1);
    assert.equal(timeouts[0].seat, 's1');

    // Now in 'discuss' phase where turnSecondsFor returns null: no timeout should fire even after 1.5s.
    await new Promise((r) => setTimeout(r, 1500));
    assert.equal(s0.latestFrame()?.seq, 2, 'untimed discussion phase must not time out');

    s0.close();
    s1.close();
  });
});
