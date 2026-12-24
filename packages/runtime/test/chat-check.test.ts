// The chat checker in a room (boardgamecommons#175), with a stand-in for the service: what it is sent, what it stops, and that
// chat and play go on when it is slow, broken or off. scripts/compare-chat-checkers.ts measures the real one.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import type { AddressInfo } from 'node:net';
import { api, push, root, Seat, withStack, type Stack } from '../../../checks/lib.ts';
import { ChatCheckError, HARMS, jevChecker } from '../src/chat-check.ts';

const post = (stack: Stack, path: string, body: object) => api(stack, 'POST', `/api/v1${path}`, body);
const isChat = (id: string) => (m: any) => m.t === 'chat' && m.message.id === id;
const isError = (id: string) => (m: any) => m.t === 'error' && m.clientMessageId === id;

/** Answers as the service does: "cruel" scores high, "slow" waits, "broken" fails. */
async function standIn() {
  const asked: any[] = [];
  const server = createServer((req, res) => {
    let body = '';
    req.on('data', (d) => (body += d)).on('end', () => {
      const sent = JSON.parse(body);
      asked.push({ ...sent, key: req.headers.authorization });
      const text: string = sent.state.message;
      const answers = Object.fromEntries(Object.keys(HARMS).map((id) => [id, { type: 'noul', noul: id === 'cruel' && text.includes('cruel') ? 0.95 : 0.05 }]));
      if (text.includes('broken')) res.writeHead(500).end();
      else if (text.includes('garbled')) res.end(`you said: ${text}`);
      else setTimeout(() => res.end(JSON.stringify({ answers })), text.includes('stuck') ? 5000 : text.includes('slow') ? 600 : 0);
    });
  });
  await new Promise<void>((done) => server.listen(0, '127.0.0.1', done));
  return { asked, url: `http://127.0.0.1:${(server.address() as AddressInfo).port}`, close: () => (server.closeAllConnections(), server.close()) };
}

async function table(stack: Stack, visibility: string) {
  const { linkToken } = await push(stack, `${root}/packages/games/hex`);
  const { tableId } = (await post(stack, '/tables', { linkToken, seats: 2, visibility, testerId: 'ana' })).body;
  const seats: { seat: Seat; token: string }[] = [];
  for (const who of ['Ana', 'Ben']) {
    const { token } = (await post(stack, `/tables/${tableId}/join`, { nickname: who, testerId: who.toLowerCase() })).body;
    seats.push({ seat: new Seat(stack, tableId, token), token });
  }
  for (const { seat } of seats) await seat.connect(); // the first frame comes once both have sat down
  return { tableId, ana: seats[0], ben: seats[1] };
}

test('a checker stops what it is sure of, reads the messages before it, and is told nothing about who is talking', async () => {
  const service = await standIn();
  try {
    await withStack(async (stack) => {
      const { ana, ben } = await table(stack, 'public');
      const heard = ben.seat.next(isChat('m1'));
      ana.seat.send({ t: 'chat', text: 'I will kill you next turn', clientMessageId: 'm1' });
      await heard;
      const told = ben.seat.next(isError('m2'));
      ben.seat.send({ t: 'chat', text: 'something cruel', clientMessageId: 'm2' });
      assert.match(((await told) as any).error, /doesn’t allow messages like that/);
      assert.ok(!ana.seat.raw.some((r) => r.includes('something cruel')), 'nobody else saw it');
      assert.equal(service.asked.length, 2);
      assert.deepEqual(service.asked[1].state, { earlier_messages: ['I will kill you next turn'], message: 'something cruel' });
      assert.equal(service.asked[1].key, 'Bearer test-key');
      assert.doesNotMatch(JSON.stringify(service.asked), /"(ana|ben|s0|s1)"/i);

      // The word filter goes first, so a listed word is never sent out.
      const listed = ana.seat.next(isError('m3'));
      ana.seat.send({ t: 'chat', text: 'oh sh1t', clientMessageId: 'm3' });
      await listed;
      assert.equal(service.asked.length, 2);
      ana.seat.close();
      ben.seat.close();
    }, { chatCheck: { key: 'test-key', url: service.url } });
  } finally {
    service.close();
  }
});

test('a slow or broken checker keeps messages in order and never holds up a move or loses a message', async () => {
  const service = await standIn();
  try {
    await withStack(async (stack) => {
      const { ana, ben } = await table(stack, 'public');
      const order: string[] = [];
      const note = (id: string) => ben.seat.next(isChat(id)).then(() => order.push(id));
      const all = [note('slow'), note('quick'), note('broken')];
      ana.seat.send({ t: 'chat', text: 'slow one', clientMessageId: 'slow' });
      ana.seat.send({ t: 'chat', text: 'quick one', clientMessageId: 'quick' });
      ana.seat.send({ t: 'chat', text: 'broken one', clientMessageId: 'broken' });
      const { seq, legalMoves } = ana.seat.latestFrame()!;
      const moved = ben.seat.frameAtLeast(seq + 1).then(() => order.push('move'));
      ana.seat.send({ t: 'move', move: legalMoves[0], clientMoveId: 'mv' });
      await Promise.all([...all, moved]);
      assert.deepEqual(order, ['move', 'slow', 'quick', 'broken']);

      // Given up on after a second and a half, and sent. Two at once wait no longer than one.
      const started = Date.now();
      const late = ['stuck1', 'stuck2'].map((id) => ben.seat.next(isChat(id)));
      for (const id of ['stuck1', 'stuck2']) ben.seat.send({ t: 'chat', text: 'stuck one', clientMessageId: id });
      await Promise.all(late);
      assert.ok(Date.now() - started < 2800, `${Date.now() - started} ms`);
      ana.seat.close();
      ben.seat.close();
    }, { chatCheck: { key: 'test-key', url: service.url } });
  } finally {
    service.close();
  }
});

test('refused messages count towards the chat limit, and a host who turns the filter off turns the checker off', async () => {
  const service = await standIn();
  try {
    await withStack(async (stack) => {
      const { tableId, ana, ben } = await table(stack, 'private');
      for (let i = 0; i < 6; i++) {
        const told = ana.seat.next(isError(`c${i}`));
        ana.seat.send({ t: 'chat', text: `cruel ${i}`, clientMessageId: `c${i}` });
        assert.match(((await told) as any).error, i < 5 ? /messages like that/ : /too quickly/);
      }
      assert.equal(service.asked.length, 5);
      assert.equal((await post(stack, `/tables/${tableId}/chat-settings`, { token: ana.token, filter: false })).status, 200);
      const heard = ana.seat.next(isChat('off'));
      ben.seat.send({ t: 'chat', text: 'cruel but allowed here', clientMessageId: 'off' });
      await heard;
      assert.equal(service.asked.length, 5, 'nothing is sent out once the filter is off');
      ana.seat.close();
      ben.seat.close();
    }, { chatCheck: { key: 'test-key', url: service.url } });
  } finally {
    service.close();
  }
});

test('without a key nothing is sent out, and a message is dropped if its seat changes hands while it is read', async () => {
  const service = await standIn();
  try {
    await withStack(async (stack) => {
      const { ana, ben } = await table(stack, 'public');
      const heard = ben.seat.next(isChat('m1'));
      ana.seat.send({ t: 'chat', text: 'cruel, with no checker', clientMessageId: 'm1' });
      await heard;
      assert.equal(service.asked.length, 0);
      ana.seat.close();
      ben.seat.close();
    }, { chatCheck: { key: '', url: service.url } });
    await withStack(async (stack) => {
      const { tableId, ana, ben } = await table(stack, 'public');
      const recovery = (await post(stack, `/tables/${tableId}/reclaim-token`, { token: ana.token })).body;
      ana.seat.send({ t: 'chat', text: 'slow words from the old owner', clientMessageId: 'old' });
      while (!service.asked.length) await new Promise((done) => setTimeout(done, 10));
      assert.equal((await post(stack, `/tables/${tableId}/reclaim`, { token: recovery.reclaimToken, testerId: 'ana-new' })).status, 200);
      const next = ben.seat.next(isChat('new'));
      ben.seat.send({ t: 'chat', text: 'after it', clientMessageId: 'new' }); // goes out in turn, so the old one has been settled
      await next;
      assert.ok(!ben.seat.raw.some((r) => r.includes('old owner')));
      ben.seat.close();
    }, { chatCheck: { key: 'test-key', url: service.url } });
  } finally {
    service.close();
  }
});

test('what changes while a message is read is respected, and one sent again is read once', async () => {
  const service = await standIn();
  try {
    await withStack(async (stack) => {
      const { tableId, ana, ben } = await table(stack, 'private');
      const settings = (change: object) => post(stack, `/tables/${tableId}/chat-settings`, { token: ana.token, ...change });
      const reading = async (n: number) => {
        while (service.asked.length < n) await new Promise((done) => setTimeout(done, 10));
      };
      const say = (who: typeof ana, id: string, text: string) => who.seat.send({ t: 'chat', text, clientMessageId: id });

      // Sent again and again while it waits: one call, one message, no error.
      const once = ben.seat.next(isChat('again'));
      for (let i = 0; i < 6; i++) say(ana, 'again', 'slow and repeated');
      await once;
      assert.equal(service.asked.length, 1);
      assert.ok(!ana.seat.messages.some((m) => m.t === 'error'));

      // The filter goes off while one waits: the next needs no reading, and still comes second.
      const both = ['first', 'second'].map((id) => ana.seat.next(isChat(id)));
      say(ben, 'first', 'slow first');
      await reading(2);
      assert.equal((await settings({ filter: false })).status, 200);
      say(ben, 'second', 'said while the filter is off');
      await Promise.all(both);
      const ids = ana.seat.messages.flatMap((m) => (m.t === 'chat' ? [m.message.id] : []));
      assert.deepEqual(ids.slice(-2), ['first', 'second']);
      assert.equal(service.asked.length, 2);

      // On again: nothing from before then is ever sent out.
      await settings({ filter: true });
      const after = ana.seat.next(isChat('after'));
      say(ben, 'after', 'filter is back');
      await after;
      assert.deepEqual(service.asked[2].state.earlier_messages, []);

      // Reactions only, set while one waits.
      const held = ben.seat.next(isError('held'));
      say(ben, 'held', 'slow then held');
      await reading(4);
      await settings({ reactionsOnly: true });
      assert.match(((await held) as any).error, /reactions only/);
      await settings({ reactionsOnly: false });

      // A player who takes back their chat takes back what is still being read.
      say(ana, 'gone', 'slow then forgotten');
      await reading(5);
      assert.equal((await post(stack, `/tables/${tableId}/forget`, { token: ana.token })).status, 200);
      const last = ben.seat.next(isChat('last'));
      say(ben, 'last', 'the end');
      await last;
      assert.ok(!ben.seat.raw.some((r) => r.includes('then forgotten')));
      ana.seat.close();
      ben.seat.close();
    }, { chatCheck: { key: 'test-key', url: service.url } });
  } finally {
    service.close();
  }
});

test('an answer that quotes the message fails without its words, so they can be logged', async () => {
  const service = await standIn();
  try {
    const check = jevChecker({ key: 'secret-key', url: service.url, timeoutMs: 300 });
    const why = (text: string) => check({ text, before: [] }).then(() => 'answered', (e) => (e instanceof ChatCheckError ? [e.reason, e.status].filter(Boolean).join(' ') : `unexpected ${e}`));
    assert.equal(await why('garbled'), 'unreadable');
    assert.equal(await why('broken'), 'status 500');
    assert.equal(await why('stuck'), 'too-slow');
  } finally {
    service.close();
  }
  assert.equal(await jevChecker({ key: 'k', url: service.url })({ text: 'x', before: [] }).catch((e) => e.reason), 'no-answer');
});

test('the messages sent with one for everyone never include what a team said to itself', async () => {
  const service = await standIn();
  try {
    await withStack(async (stack) => {
      const { linkToken } = await push(stack, `${root}/checks/fixtures/partners`);
      const { tableId } = (await post(stack, '/tables', { linkToken, seats: 4, testerId: 'ana' })).body;
      const seats: Seat[] = [];
      for (const who of ['Ana', 'Ben', 'Cleo', 'Dev']) {
        const { token } = (await post(stack, `/tables/${tableId}/join`, { nickname: who, testerId: who.toLowerCase() })).body;
        seats.push(new Seat(stack, tableId, token));
      }
      for (const s of seats) await s.connect();
      const say = async (i: number, id: string, text: string, to?: 'team') => {
        const heard = seats[i].next(isChat(id));
        seats[i].send({ t: 'chat', text, clientMessageId: id, ...(to && { to }) });
        await heard;
      };
      await say(0, 'a', 'hello all');
      await say(0, 'b', 'only for red', 'team');
      await say(1, 'c', 'only for blue', 'team');
      await say(2, 'd', 'red again', 'team');
      await say(1, 'e', 'good luck');
      const earlier = (text: string) => service.asked.find((a) => a.state.message === text).state.earlier_messages;
      assert.deepEqual(earlier('red again'), ['hello all', 'only for red']);
      assert.deepEqual(earlier('good luck'), ['hello all']);
      for (const s of seats) s.close();
    }, { chatCheck: { key: 'test-key', url: service.url } });
  } finally {
    service.close();
  }
});
