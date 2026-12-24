// What a team says to itself never reaches the other team or a spectator: not live, on a reconnect, after a restart, in a
// report, or in the log and replay.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { join as pathJoin } from 'node:path';
import type { ServerMessage } from '@boardgamecommons/core';
import { api, createTable, join, push, root, Seat, withStack } from '../../../checks/lib.ts';
import { openCatalog } from '../src/catalog-node.ts';

const isChat = (id: string) => (m: ServerMessage) => m.t === 'chat' && m.message.id === id;
const refused = (id: string) => (m: any) => m.t === 'error' && m.clientMessageId === id;
const SECRET = 'meet me at the lighthouse';

test('team chat reaches the team alone', async () => {
  await withStack(async (stack) => {
    const { linkToken } = await push(stack, `${root}/checks/fixtures/partners`);
    const { tableId } = await createTable(stack, linkToken, 4);
    const tokens: string[] = [];
    for (const n of ['Ana', 'Ben', 'Cleo', 'Dev']) tokens.push((await join(stack, tableId, n)).token);
    const open = async (token: string) => {
      const s = new Seat(stack, tableId, token);
      const history = s.next((m) => m.t === 'chat-history', 1500).catch(() => null);
      await s.connect();
      return { s, texts: async () => ((await history) as any)?.messages.map((m: any) => m.text) ?? [] };
    };
    const seats = await Promise.all(tokens.map(async (t) => (await open(t)).s));
    const watcher = (await open('')).s;
    const [ana, ben, cleo, dev] = seats;
    const say = async (from: Seat, hears: Seat, id: string, text: string, to?: 'team') => {
      const heard = hears.next(isChat(id));
      from.send({ t: 'chat', text, clientMessageId: id, ...(to && { to }) });
      return ((await heard) as any).message;
    };

    assert.equal((await say(ana, cleo, 'red', SECRET, 'team')).team, 'Red');
    assert.equal((await say(ben, dev, 'blue', 'blue plan', 'team')).team, 'Blue');
    assert.equal((await say(dev, watcher, 'all', 'good luck')).team, undefined); // sent last, so everything before it has arrived
    for (const s of [ben, dev, watcher]) assert.ok(!s.raw.some((r) => r.includes(SECRET)));
    for (const s of [ana, cleo, watcher]) assert.ok(!s.raw.some((r) => r.includes('blue plan')));

    // A rival who guesses the id is told nothing about the message.
    const guess = ben.next(refused('red'));
    ben.send({ t: 'chat', text: 'x', clientMessageId: 'red' });
    assert.ok(!JSON.stringify(await guess).includes(SECRET));
    const odd = ben.next(refused('odd'));
    ben.send({ t: 'chat', text: 'x', clientMessageId: 'odd', to: 'Red' as 'team' });
    await odd;

    // A report: a rival can't name the message, and the ones sent with another are those the reporter could read.
    const report = (i: number, messageId: string) => api(stack, 'POST', `/api/v1/tables/${tableId}/message-reports`, { token: tokens[i], messageId });
    assert.equal((await report(1, 'red')).status, 404);
    assert.equal((await report(1, 'all')).body.sent, 2);
    assert.equal((await report(2, 'red')).body.sent, 1);
    const db = openCatalog(pathJoin(stack.dataDir, 'catalog.sqlite'));
    const reports = db.messageReports();
    db.close();
    assert.ok(!reports.find((r) => r.message_id === 'all')!.messages.includes(SECRET));

    // The rest of the game. A team can't write to itself once the game says so, and nothing it said is in the record.
    for (let i = 0; i < 12; i++) {
      await seats[i % 4].frameAtLeast(i);
      seats[i % 4].send({ t: 'move', move: { type: 'pass' }, clientMoveId: `m${i}` });
    }
    const end = await ana.frameAtLeast(12);
    assert.deepEqual(end.outcome!.teamScores, { Red: 0, Blue: 0 });
    const late = ana.next(refused('late'));
    ana.send({ t: 'chat', text: SECRET, clientMessageId: 'late', to: 'team' });
    assert.match(((await late) as any).error, /your team/);
    for (const path of ['', '/log', '/replay', '/replay/frame?move=3']) assert.ok(!JSON.stringify((await api(stack, 'GET', `/api/v1/tables/${tableId}${path}`)).body).includes(SECRET), path);
    for (const s of [...seats, watcher]) s.close();

    await stack.restart();
    const back: Awaited<ReturnType<typeof open>>[] = [];
    for (const t of [...tokens, '']) back.push(await open(t)); // one at a time: a room just woken refuses a watcher while seats wait
    assert.deepEqual(await Promise.all(back.map((b) => b.texts())), [
      [SECRET, 'good luck'], ['blue plan', 'good luck'], [SECRET, 'good luck'], ['blue plan', 'good luck'], ['good luck'],
    ]);
    for (const b of back) b.s.close();
  });
});

test('a player who opens a link the host made reads nothing the team said before', async () => {
  await withStack(async (stack) => {
    const { linkToken } = await push(stack, `${root}/checks/fixtures/partners`);
    const { tableId } = await createTable(stack, linkToken, 4);
    const tokens: string[] = [];
    for (const n of ['Ana', 'Ben', 'Cleo', 'Dev']) tokens.push((await join(stack, tableId, n)).token);
    const post = (path: string, body: object) => api(stack, 'POST', `/api/v1/tables/${tableId}${path}`, body);
    const ben = new Seat(stack, tableId, tokens[1]);
    const dev = new Seat(stack, tableId, tokens[3]);
    await ben.connect();
    await dev.connect();
    const say = async (from: Seat, id: string, to?: 'team') => {
      const heard = from.next(isChat(id));
      from.send({ t: 'chat', text: id, clientMessageId: id, ...(to && { to }) });
      await heard;
    };
    await say(dev, 'hello');
    await say(dev, 'dev before', 'team');
    await say(ben, 'ben before', 'team');

    // Ana hosts, on the other team. She makes a link for Dev's seat, Ben goes on writing, and she opens it herself.
    const link = (await post('/seats/s3/reissue', { token: tokens[0] })).body;
    await say(ben, 'ben meanwhile', 'team');
    const { token } = (await post('/reclaim', { token: link.reclaimToken })).body;
    const taken = new Seat(stack, tableId, token);
    const history = taken.next((m) => m.t === 'chat-history');
    await taken.connect();
    assert.deepEqual(((await history) as any).messages.map((m: any) => m.text), ['hello']);
    assert.equal((await post('/message-reports', { token, messageId: 'ben before' })).status, 404);
    const again = taken.next(refused('dev before'));
    taken.send({ t: 'chat', text: 'x', clientMessageId: 'dev before' });
    await again;
    await say(ben, 'ben after', 'team');
    assert.equal((await post('/message-reports', { token, messageId: 'ben after' })).body.sent, 2);
    assert.ok(!taken.raw.some((r) => /before|meanwhile/.test(r) && !r.includes('"error"')));

    // A player who moves their own seat to another browser keeps what they were sent.
    const own = (await post('/reclaim-token', { token })).body;
    const moved = new Seat(stack, tableId, (await post('/reclaim', { token: own.reclaimToken })).body.token);
    const kept = moved.next((m) => m.t === 'chat-history');
    await moved.connect();
    assert.deepEqual(((await kept) as any).messages.map((m: any) => m.text), ['hello', 'ben after']);
    for (const s of [ben, dev, taken, moved]) s.close();
  });
});
