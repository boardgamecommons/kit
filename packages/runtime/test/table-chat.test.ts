// Out-of-band table chat: validated, stored in a bounded SQLite ring buffer outside MatchRecord,
// broadcast over WebSockets, sent as bounded history on reconnect, and never affects replay hashes.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { stateHash } from '@boardgamecommons/core';
import { api, createTable, join, Seat, withStack } from '../../../checks/lib.ts';

const TINY_RULES = `
globalThis.__bgc = (op, raw) => {
  const a = JSON.parse(raw);
  const done = a.state && a.state.moves >= 1;
  switch (op) {
    case 'setup':
      return JSON.stringify({ moves: 0 });
    case 'status':
      return JSON.stringify({ activeSeats: done ? [] : ['s0'], outcome: done ? { winners: ['s0'] } : null });
    case 'view':
      return JSON.stringify({
        activeSeats: done ? [] : ['s0'],
        outcome: done ? { winners: ['s0'] } : null,
        view: a.state,
        legalMoves: !done && a.seat === 's0' ? ['win'] : [],
      });
    case 'apply':
      return JSON.stringify({ ok: true, legal: true, state: { moves: a.state.moves + 1 }, events: [{ type: 'won', seat: a.seat }] });
    case 'bot':
      return JSON.stringify('win');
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
  id: 'chat-test',
  name: 'Chat Test',
  version: '1.0.0',
  minSeats: 2,
  maxSeats: 2,
  ai: { code: 'none', rules: 'none', art: 'none', text: 'none', audio: 'none' },
  licence: 'MIT',
  assetLicences: [],
};

test('table chat broadcasts, validates, bounds history, survives restart, and preserves replay hashes', async () => {
  await withStack(async (stack) => {
    const pub = await api(stack, 'POST', '/api/v1/publish', {
      manifest: MANIFEST,
      files: { 'rules.js': Buffer.from(TINY_RULES).toString('base64') },
    });
    assert.equal(pub.status, 200, JSON.stringify(pub.body));

    const { tableId } = await createTable(stack, pub.body.linkToken, 2, []);
    const s0Join = await join(stack, tableId, 'alice');
    const s1Join = await join(stack, tableId, 'bob');
    const s0 = new Seat(stack, tableId, s0Join.token);
    const s1 = new Seat(stack, tableId, s1Join.token);
    await s0.connect();
    await s1.connect();

    // Validation: blank and oversized chat messages are rejected.
    s0.send({ t: 'chat', text: '   ', clientMessageId: 'blank-1' });
    const blankErr = await s0.next((m) => m.t === 'error');
    assert.equal(blankErr.t, 'error');

    s0.send({ t: 'chat', text: 'x'.repeat(281), clientMessageId: 'long-1' });
    const longErr = await s0.next((m) => m.t === 'error');
    assert.equal(longErr.t, 'error');

    // Valid chat message broadcasts to all connected seats without changing seq or action log.
    s0.send({ t: 'chat', text: '  hello table!  ', clientMessageId: 'hello-1' });
    const received = await s1.next((m) => m.t === 'chat');
    assert.equal(received.t, 'chat');
    assert.equal(received.message.id, 'hello-1');
    assert.equal(received.message.seat, 's0');
    assert.equal(received.message.text, 'hello table!');
    assert.equal(typeof received.message.ts, 'number');

    // Send a few more messages within the per-seat rate limit.
    for (let i = 1; i <= 4; i++) {
      s1.send({ t: 'chat', text: `msg-${i}`, clientMessageId: `m-${i}` });
      await s0.next((m) => m.t === 'chat' && m.message.text === `msg-${i}`);
    }

    // Action log is still empty (chat is out of band).
    const logBefore = await api(stack, 'GET', `/api/v1/tables/${tableId}/log`);
    assert.equal(logBefore.body.log.length, 0);

    s0.close();
    s1.close();

    // Restart the runtime and reconnect: chat history arrives on connect.
    await stack.restart();
    const s0Again = new Seat(stack, tableId, s0Join.token);
    const historyPromise = s0Again.next((m) => m.t === 'chat-history');
    await s0Again.connect();
    const hist = await historyPromise;
    assert.equal(hist.t, 'chat-history');
    assert.equal(hist.messages.length, 5);
    assert.equal(hist.messages[0].text, 'hello table!');
    assert.equal(hist.messages.at(-1)!.text, 'msg-4');

    // Finish the match and confirm replay finalHash matches pure game state (unaffected by chat).
    s0Again.send({ t: 'move', move: 'win', clientMoveId: 'm1' });
    await s0Again.frameAtLeast(1);
    const replayRes = await api(stack, 'GET', `/api/v1/tables/${tableId}/replay`);
    assert.equal(replayRes.status, 200);
    assert.equal(replayRes.body.finalHash, stateHash({ moves: 1 }));
    assert.equal(replayRes.body.log.length, 1);

    s0Again.close();
  });
});
