// A question whose answerers are a secret (Game.asking), at a real table: what the room tells the other players and a watcher in frames,
// the log, nudges and time-outs. packages/core/test/asking.test.ts covers the frames themselves.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import type { Frame } from '@boardgamecommons/core';
import { api, createTable, join, Seat, withStack } from '../../../checks/lib.ts';

// s2 puts a tile down first, then s0. The other three are asked, and of those only s2 and s3 ever have a choice.
const RULES = `
globalThis.__bgc = (op, raw) => {
  const a = JSON.parse(raw);
  const seats = ['s0', 's1', 's2', 's3'];
  const by = (s) => seats[s.round === 0 ? 2 : 0];
  const due = (s) => (s.round > 1 ? [] : s.open ? seats.filter((x) => x !== by(s) && !s.said.includes(x)) : [by(s)]);
  const status = (s) => ({
    activeSeats: due(s),
    ...(s.open ? { asking: true, choosing: due(s).filter((x) => x !== 's0' && x !== 's1') } : {}),
    outcome: s.round > 1 ? { winners: ['s0'] } : null,
    turnSeconds: s.open || s.round === 0 ? 3 : null,
  });
  const s = a.state;
  switch (op) {
    case 'setup': return JSON.stringify({ round: 0, open: false, said: [] });
    case 'status': return JSON.stringify(status(s));
    case 'view': return JSON.stringify({ ...status(s), view: { round: s.round, open: s.open }, legalMoves: a.seat !== null && due(s).includes(a.seat) ? (s.open && a.seat > 's1' ? ['ok', 'no'] : ['ok']) : [] });
    case 'apply': {
      if (!due(s).includes(a.seat)) return JSON.stringify({ ok: false, error: 'not yours' });
      if (!s.open) return JSON.stringify({ ok: true, legal: true, reveal: true, state: { ...s, open: true, said: [] }, events: [{ type: 'put', seat: a.seat }] });
      const next = { ...s, said: [...s.said, a.seat] };
      return JSON.stringify({ ok: true, legal: true, reveal: true, state: due(next).length ? next : { round: s.round + 1, open: false, said: [] }, events: [] });
    }
    case 'bot': return JSON.stringify('ok');
    case 'abandon': return JSON.stringify(s);
    case 'secrets': return JSON.stringify([]);
    case 'secretAudiences': return JSON.stringify({});
  }
  throw new Error('unknown op ' + op);
};
`;
const MANIFEST = {
  id: 'hex', name: 'Hex', version: '1.0.0', minSeats: 4, maxSeats: 4,
  ai: { code: 'none', rules: 'none', art: 'none', text: 'none', audio: 'none' }, licence: 'MIT', assetLicences: [],
};

test('nothing the room sends says who has an answer to give, who gave one, or who ran out of time', async () => {
  await withStack(async (stack) => {
    const pub = await api(stack, 'POST', '/api/v1/publish', { manifest: MANIFEST, files: { 'rules.js': Buffer.from(RULES).toString('base64') } });
    assert.equal(pub.status, 200, JSON.stringify(pub.body));
    const { tableId } = await createTable(stack, pub.body.linkToken, 4);
    const seats: Seat[] = [];
    for (const name of ['ana', 'ben', 'cat', 'dee']) seats.push(new Seat(stack, tableId, (await join(stack, tableId, name)).token));
    const watcher = new Seat(stack, tableId, '');
    const all = [...seats, watcher];
    for (const s of all) await s.connect(); // a busy room turns a watcher away
    const at = (seq: number) => Promise.all(all.map((s) => s.frameAtLeast(seq))) as Promise<Frame[]>;
    const [s0, s1, s2, s3] = seats;

    // s2's own turn runs out, which everyone is told of. Then s3 is the only one with an answer, and its time runs out too.
    let frames = await at(1);
    for (const f of frames) assert.deepEqual(f.timedOutSeats, ['s2']);
    assert.deepEqual(frames.map((f) => f.activeSeats), [['s1', 's3'], ['s0', 's3'], ['s0', 's1', 's3'], ['s0', 's1', 's3'], ['s0', 's1', 's3']]);
    assert.ok(frames.every((f) => f.asking && f.turnDeadlineMs === frames[0].turnDeadlineMs), 'and all have the same clock');
    const refused = [s0, s1].map((s) => s.next((m) => m.t === 'rest')); // listening before either can come
    s0.send({ t: 'nudge', to: 's1' });
    s1.send({ t: 'nudge', to: 's3' });
    for (const m of await Promise.all(refused)) assert.deepEqual(m, { t: 'rest', what: 'nudge', ms: 0 }, 'a nudge is refused alike, whoever it is for');

    frames = await at(2);
    for (const [i, f] of frames.entries()) {
      assert.deepEqual(f.timedOutSeats, ['s2'], 's3 is not marked');
      const last = f.log.at(-1)!;
      if (i === 3) assert.deepEqual([last.mine, last.events.map((e) => e.type)], [true, ['turn-timeout']], 'only s3 is told');
      else assert.deepEqual(last, { seq: 2, seat: '', events: [], ...(i < 2 ? { mine: true } : {}) });
    }

    // Both s2 and s3 have a choice now. s2 makes one, and nobody else hears a thing.
    s0.send({ t: 'move', move: 'ok', clientMoveId: 'put' });
    await at(3);
    const before = [s0, s1, s3, watcher].map((s) => s.raw.length);
    s2.send({ t: 'move', move: 'ok', clientMoveId: 'secret' });
    const own = (await s2.next((m) => m.t === 'frame')) as { frame: Frame };
    assert.deepEqual([own.frame.answered, own.frame.activeSeats, own.frame.timedOutSeats], [true, ['s1', 's3'], ['s2']]);
    await new Promise((done) => setTimeout(done, 200));
    assert.deepEqual([s0, s1, s3, watcher].map((s) => s.raw.length), before);
    s3.send({ t: 'move', move: 'no', clientMoveId: 'also' });
    frames = await at(4);
    for (const [i, f] of frames.entries()) {
      assert.deepEqual(f.timedOutSeats, ['s2'], 'its mark from before stays, as losing it would say that it had a choice');
      assert.deepEqual(f.log.at(-1), { seq: 4, seat: '', events: [], ...(i > 0 && i < 4 ? { mine: true } : {}) });
    }
    const { body } = await api(stack, 'GET', `/api/v1/tables/${tableId}/log`);
    assert.deepEqual(body.log.map((e: { seat: string }) => e.seat), ['s2', '', 's0', '']);
    assert.ok(!/secret|also/.test(JSON.stringify(body)), 'the log keeps back the ids that pages gave their answers');
    assert.equal(body.log[2].clientMoveId, 'put');

    // Everything sent to the others from the first frame to now, whatever message it came in.
    for (const s of [s0, s1, s2, watcher]) assert.ok(!s.raw.some((r) => r.includes('"turn-timeout","seat":"s3"')));
    all.forEach((s) => s.close());
  });
});

test('a player who never arrives loses the seat whether or not there was an answer to give', async () => {
  await withStack(async (stack) => {
    const pub = await api(stack, 'POST', '/api/v1/publish', { manifest: MANIFEST, files: { 'rules.js': Buffer.from(RULES).toString('base64') } });
    const sat: { tableId: string; token: string }[] = [];
    for (const nickname of ['Ana', 'Ben', 'Cat', 'Dee']) sat.push((await api(stack, 'POST', `/api/v1/links/${pub.body.linkToken}/play`, { nickname, testerId: `tester-${nickname}`, pace: 'live' })).body);
    // Ben, who is s1, has no page open. The one with an answer to give is Dee, who is here.
    const here = [0, 2, 3].map((i) => new Seat(stack, sat[i].tableId, sat[i].token));
    await Promise.all(here.map((s) => s.connect()));
    here[1].send({ t: 'move', move: 'ok', clientMoveId: 'put' });
    const asked = await here[0].frameAtLeast(1);
    assert.ok(asked.turnDeadlineMs! - asked.serverNowMs! <= 1000, 'the clock is the short one, whoever it is short for');
    const f = await here[0].frameAtLeast(2, 1900);
    assert.deepEqual([f.bots, f.log.at(-1)!.events.map((e) => e.type), f.asking], [['s1'], ['seat-left'], true], 'and the question is still open');
    here.forEach((s) => s.close());
  }, { paces: { live: { goneMs: 60_000, goneWithAlertsMs: 60_000, firstMoveSeconds: 1, turnSeconds: 20 } } });
});
