// Block, filter, report and chat settings on the host (boardgamecommons#98). The word list has its own test, filter.test.ts.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { join as pathJoin } from 'node:path';
import { api, push, root, Seat, withStack, type Stack } from '../../../checks/lib.ts';
import { openCatalog } from '../src/catalog-node.ts';

const as = async (stack: Stack, method: string, path: string, tester: string) => {
  const res = await fetch(`${stack.apiUrl}/api/v1${path}`, { method, headers: { 'x-bgc-tester': tester } });
  return { status: res.status, body: (await res.json()) as any };
};
const post = (stack: Stack, path: string, body: object) => api(stack, 'POST', `/api/v1${path}`, body);
const sit = async (stack: Stack, tableId: string, nickname: string, testerId: string) => {
  const r = await post(stack, `/tables/${tableId}/join`, { nickname, testerId });
  assert.equal(r.status, 200, JSON.stringify(r.body));
  return r.body as { seat: string; token: string };
};
const error = (m: { t: string }) => m.t === 'error';

test('a block keeps two browsers apart on public tables and their rematches, both ways, and nowhere else', async () => {
  await withStack(async (stack) => {
    const { linkToken } = await push(stack, `${root}/packages/games/hex`);
    const table = async (visibility: string) => (await post(stack, '/tables', { linkToken, seats: 2, visibility, testerId: 'ana' })).body.tableId as string;
    const listed = async (tester: string) => (await as(stack, 'GET', '/tables?visibility=public', tester)).body.tables.map((t: any) => t.tableId);

    const first = await table('public');
    const ana = await sit(stack, first, 'Ana', 'ana');
    const ben = await sit(stack, first, 'Ben', 'ben');

    assert.equal((await post(stack, `/tables/${first}/block`, { token: 'nope', seat: 's1', testerId: 'ana' })).status, 403);
    assert.equal((await post(stack, `/tables/${first}/block`, { token: ana.token, seat: 's0', testerId: 'ana' })).status, 400, 'not yourself');
    assert.equal((await post(stack, `/tables/${first}/block`, { token: ana.token, seat: 's9', testerId: 'ana' })).status, 404);
    const made = await post(stack, `/tables/${first}/block`, { token: ana.token, seat: 's1', testerId: 'ana' });
    assert.equal(made.status, 200, JSON.stringify(made.body));
    assert.equal((await post(stack, `/tables/${first}/block`, { token: ana.token, seat: 's1', testerId: 'ana' })).body.id, made.body.id, 'blocking twice is one block');

    // Only the blocker is told, and no answer carries anyone's browser id.
    assert.deepEqual((await as(stack, 'GET', `/tables/${first}`, 'ana')).body.blocked, { s1: made.body.id });
    assert.deepEqual((await as(stack, 'GET', `/tables/${first}`, 'ben')).body.blocked, {});
    const mine = await as(stack, 'GET', '/blocks', 'ana');
    assert.deepEqual(mine.body.blocks.map((b: any) => [b.id, b.nickname]), [[made.body.id, 'Ben']]);
    assert.doesNotMatch(JSON.stringify(mine.body), /"ben"/);
    assert.deepEqual((await as(stack, 'GET', '/blocks', 'ben')).body.blocks, []);

    // Ana's next public table: Ben neither sees it nor can sit at it, by its address or as the "another table" on offer.
    const second = await table('public');
    await sit(stack, second, 'Ana', 'ana');
    assert.deepEqual(await listed('cleo'), [second]);
    assert.deepEqual(await listed('ben'), []);
    assert.deepEqual((await as(stack, 'GET', `/links/${linkToken}`, 'ben')).body.openTables, []);
    assert.equal((await as(stack, 'GET', `/tables/${first}`, 'ben')).body.openTableId, null);
    assert.equal((await as(stack, 'GET', `/tables/${first}`, 'cleo')).body.openTableId, second);
    const refused = await post(stack, `/tables/${second}/join`, { nickname: 'Ben', testerId: 'ben' });
    assert.equal(refused.status, 403);
    assert.equal(refused.body.code, 'TABLE_UNAVAILABLE');
    assert.doesNotMatch(refused.body.error, /block/i, 'the blocked player is not told why');
    assert.equal((await as(stack, 'GET', `/tables/${second}`, 'cleo')).body.seats[1].nickname, null, 'the seat stays open');

    // Ben's table: the one who blocked is kept out too, and is told.
    const third = await table('public');
    await sit(stack, third, 'Ben', 'ben');
    assert.ok(!(await listed('ana')).includes(third));
    const own = await post(stack, `/tables/${third}/join`, { nickname: 'Ana', testerId: 'ana' });
    assert.equal(own.status, 403);
    assert.match(own.body.error, /you blocked/);

    // A private link was sent by someone, so it still works.
    const friends = await table('private');
    await sit(stack, friends, 'Ana', 'ana');
    await sit(stack, friends, 'Ben', 'ben');

    // The rematch of a public table is held to the same rule.
    const seat = new Seat(stack, first, ben.token);
    await seat.connect();
    const db = openCatalog(pathJoin(stack.dataDir, 'catalog.sqlite'));
    db.recordMoves(first, 1, ['s0'], Date.now());
    db.close();
    seat.close();
    const again = await post(stack, `/tables/${first}/rematch`, { token: ana.token });
    assert.equal(again.status, 200, JSON.stringify(again.body));
    await sit(stack, again.body.tableId, 'Ana', 'ana');
    assert.equal((await post(stack, `/tables/${again.body.tableId}/join`, { nickname: 'Ben', testerId: 'ben' })).body.code, 'TABLE_UNAVAILABLE');

    // Only its maker can lift it.
    assert.equal((await as(stack, 'DELETE', `/blocks/${made.body.id}`, 'ben')).status, 404);
    assert.equal((await as(stack, 'DELETE', `/blocks/${made.body.id}`, 'ana')).status, 200);
    await sit(stack, second, 'Ben', 'ben');
  });
});

test('the filter covers names and chat, and only the host of a private table can turn it off', async () => {
  await withStack(async (stack) => {
    const { linkToken } = await push(stack, `${root}/packages/games/hex`);
    const count = () => {
      const db = openCatalog(pathJoin(stack.dataDir, 'catalog.sqlite'));
      try {
        return db.tableCount();
      } finally {
        db.close();
      }
    };
    const rude = await post(stack, '/tables', { linkToken, seats: 2, nickname: 'Sh1thead', testerId: 'ana' });
    assert.deepEqual([rude.status, rude.body.code, count()], [400, 'NAME_REFUSED', 0], 'refused before a table is made');

    for (const visibility of ['public', 'private']) {
      const { tableId } = (await post(stack, '/tables', { linkToken, seats: 2, visibility, testerId: 'ana' })).body;
      const ana = await sit(stack, tableId, 'Ana', 'ana');
      const bad = await post(stack, `/tables/${tableId}/join`, { nickname: 'fuuuck', testerId: 'ben' });
      assert.deepEqual([bad.status, bad.body.code], [400, 'NAME_REFUSED']);
      const ben = await sit(stack, tableId, 'Ben from Scunthorpe', 'ben');
      const a = new Seat(stack, tableId, ana.token);
      const b = new Seat(stack, tableId, ben.token);
      const told = visibility === 'public' ? b.next((m) => m.t === 'chat-settings') : null;
      await a.connect();
      await b.connect();
      if (told) assert.deepEqual(await told, { t: 'chat-settings', settings: { filter: true, filterLocked: true, reactionsOnly: false } });

      let answer = a.next(error);
      a.send({ t: 'chat', text: 'oh sh1t', clientMessageId: `r-${visibility}` });
      assert.equal(((await answer) as any).clientMessageId, `r-${visibility}`);
      assert.ok(!b.raw.some((r) => r.includes('sh1t')), 'nobody else saw it');
      if (!told) assert.ok(!b.raw.some((r) => r.includes('chat-settings')), 'the usual settings go without saying');

      const off = { token: ana.token, filter: false };
      assert.equal((await post(stack, `/tables/${tableId}/chat-settings`, { token: ben.token, filter: false })).status, 403, 'not the host');
      assert.equal((await post(stack, `/tables/${tableId}/chat-settings`, { token: ana.token, filter: 'no' })).status, 400);
      if (visibility === 'public') {
        assert.equal((await post(stack, `/tables/${tableId}/chat-settings`, off)).status, 409);
      } else {
        const changed = b.next((m) => m.t === 'chat-settings');
        assert.deepEqual((await post(stack, `/tables/${tableId}/chat-settings`, off)).body, { filter: false, filterLocked: false, reactionsOnly: false });
        assert.equal(((await changed) as any).settings.filter, false);
        const heard = b.next((m) => m.t === 'chat');
        a.send({ t: 'chat', text: 'oh sh1t', clientMessageId: 'ok' });
        assert.equal(((await heard) as any).message.text, 'oh sh1t');
      }

      // Reactions only is the host's to set on either kind, and lasts through a restart.
      await post(stack, `/tables/${tableId}/chat-settings`, { token: ana.token, reactionsOnly: true });
      answer = b.next(error);
      b.send({ t: 'chat', text: 'hello', clientMessageId: `q-${visibility}` });
      assert.match(((await answer) as any).error, /reactions only/);
      const clap = a.next((m) => m.t === 'reaction');
      b.send({ t: 'reaction', reaction: 'clap' });
      await clap;
      a.close();
      b.close();
      if (visibility === 'private') {
        await stack.restart();
        const back = new Seat(stack, tableId, ben.token);
        const kept = back.next((m) => m.t === 'chat-settings');
        await back.connect();
        assert.deepEqual(((await kept) as any).settings, { filter: false, filterLocked: false, reactionsOnly: true });
        back.close();
      }
    }
  });
});

test('a report carries the host\'s own copy of the message and the ten before it, once', async () => {
  await withStack(async (stack) => {
    const { linkToken } = await push(stack, `${root}/packages/games/hearts`);
    const { tableId } = (await post(stack, '/tables', { linkToken, seats: 4, testerId: 'ana' })).body;
    const joined = [];
    for (const n of ['Ana', 'Ben', 'Cleo', 'Dev']) joined.push(await sit(stack, tableId, n, n.toLowerCase()));
    const seats = joined.map((j) => new Seat(stack, tableId, j.token));
    for (const s of seats) await s.connect();
    for (let i = 0; i < 14; i++) {
      const heard = seats[0].next((m) => m.t === 'chat' && m.message.id === `m${i}`);
      seats[i % 4].send({ t: 'chat', text: `line ${i}`, clientMessageId: `m${i}` });
      await heard;
    }
    const report = (token: string, messageId: unknown) => post(stack, `/tables/${tableId}/message-reports`, { token, messageId });
    assert.equal((await report('nope', 'm13')).status, 403);
    assert.equal((await report(joined[0].token, 'gone')).status, 404);
    assert.equal((await report(joined[1].token, 'm13')).status, 400, 'not your own');
    assert.deepEqual((await report(joined[0].token, 'm13')).body, { messageId: 'm13', sent: 11 });
    assert.equal((await report(joined[0].token, 'm13')).status, 201, 'a second tap is not an error');
    assert.equal((await report(joined[0].token, 'm2')).body.sent, 3, 'fewer when there were fewer');

    const db = openCatalog(pathJoin(stack.dataDir, 'catalog.sqlite'));
    const [early, late, ...more] = db.messageReports();
    db.close();
    assert.equal(more.length, 0);
    assert.deepEqual([late.table_id, late.seat, late.reported_seat, late.message_id], [tableId, 's0', 's1', 'm13']);
    assert.deepEqual(JSON.parse(late.messages).map((m: any) => m.text), Array.from({ length: 11 }, (_, i) => `line ${i + 3}`));
    assert.equal(early.message_id, 'm2');
    assert.equal((await api(stack, 'GET', '/api/v1/message-reports')).status, 404, 'the Reference host has no admin');
    for (const s of seats) s.close();
  });
});
