import { selectPart } from '../../../scripts/test-parts.ts';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { join as pathJoin } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { test } from 'node:test';
import { api, browser, createTable, drawn, join, push, root, Seat, withStack } from '../../../checks/lib.ts';
import { figureOf } from '@boardgamecommons/core';
import { openCatalog } from '../src/catalog-node.ts';

const part = selectPart(import.meta.filename);

async function finishHexMatch(stack: Parameters<typeof createTable>[0], tableId: string, t0: string, t1: string) {
  const s0 = new Seat(stack, tableId, t0);
  const s1 = new Seat(stack, tableId, t1);
  try {
    let f0 = await s0.connect();
    let f1 = await s1.connect();
    for (let i = 0; i < 200 && !f0.outcome; i++) {
      const mover = f0.activeSeats.includes(f0.seat!) ? s0 : s1;
      const frame = mover === s0 ? f0 : f1;
      const nextSeq = f0.seq + 1;
      mover.send({ t: 'move', move: frame.legalMoves[0], clientMoveId: `m-${i}` });
      [f0, f1] = await Promise.all([s0.frameAtLeast(nextSeq), s1.frameAtLeast(nextSeq)]);
    }
    assert.ok(f0.outcome, 'Hex match finished');
  } finally {
    s0.close();
    s1.close();
  }
}

if (part('seats')) test('server-linked rematch deduplicates concurrent clicks, broadcasts live, and replays on sync and reconnect', async () => {
  await withStack(async (stack) => {
    const { linkToken } = await push(stack, `${root}/packages/games/hex`);
    const { tableId } = await createTable(stack, linkToken, 2, [], { turnSeconds: 120 });
    const p0 = await join(stack, tableId, 'Maya');
    const p1 = await join(stack, tableId, 'Alex');

    // Unfinished table rejects rematch with 409; unseated token rejects with 403.
    assert.equal((await api(stack, 'POST', `/api/v1/tables/${tableId}/rematch`, { token: 'stranger' })).status, 403);
    assert.equal((await api(stack, 'POST', `/api/v1/tables/${tableId}/rematch`, { token: p0.token })).status, 409);

    await finishHexMatch(stack, tableId, p0.token, p1.token);

    // Keep Alex connected over WebSocket to receive the live rematch broadcast.
    const alexWs = new Seat(stack, tableId, p1.token);
    await alexWs.connect();
    const liveEvent = alexWs.next((m) => m.t === 'rematch');

    // Concurrent rematch requests from both seated players resolve to one shared successor table.
    const [r0, r1] = await Promise.all([
      api(stack, 'POST', `/api/v1/tables/${tableId}/rematch`, { token: p0.token }),
      api(stack, 'POST', `/api/v1/tables/${tableId}/rematch`, { token: p1.token }),
    ]);
    assert.equal(r0.status, 200);
    assert.equal(r1.status, 200);
    assert.equal(r0.body.tableId, r1.body.tableId);
    const nextTableId: string = r0.body.tableId;
    assert.notEqual(nextTableId, tableId);

    const broadcast = await liveEvent;
    assert.equal(broadcast.t, 'rematch');
    assert.equal(broadcast.tableId, nextTableId);
    assert.ok(broadcast.initiatedBy === 'Maya' || broadcast.initiatedBy === 'Alex');

    // Sync replays the rematch event.
    const syncedRematch = alexWs.next((m) => m.t === 'rematch');
    alexWs.send({ t: 'sync' });
    const replayedSync = await syncedRematch;
    assert.equal(replayedSync.t, 'rematch');
    assert.equal(replayedSync.tableId, nextTableId);
    alexWs.close();

    // GET /tables/:id exposes rematchTableId and successor copies original settings.
    const parentInfo = await api(stack, 'GET', `/api/v1/tables/${tableId}`);
    assert.equal(parentInfo.body.rematchTableId, nextTableId);
    const nextInfo = await api(stack, 'GET', `/api/v1/tables/${nextTableId}`);
    assert.equal(nextInfo.status, 200);
    assert.equal(nextInfo.body.linkToken, linkToken);
    assert.equal(nextInfo.body.seats.length, 2);
    assert.equal(nextInfo.body.turnSeconds, 120);

    // Reconnect after full stack restart still replays the rematch event.
    await stack.restart();
    const reconnected = new Seat(stack, tableId, p1.token);
    const replayOnConnect = reconnected.next((m) => m.t === 'rematch');
    await reconnected.connect();
    const replayed = await replayOnConnect;
    assert.equal(replayed.t, 'rematch');
    assert.equal(replayed.tableId, nextTableId);
    reconnected.close();
  });
});

if (part('seats')) test('a rematch of a public table is told to its players only, and never shows the creator link token', async () => {
  await withStack(async (stack) => {
    const { linkToken } = await push(stack, `${root}/packages/games/hex`);
    const { tableId } = await createTable(stack, linkToken, 2, [], { visibility: 'public' });
    const p0 = await join(stack, tableId, 'Maya');
    const p1 = await join(stack, tableId, 'Stranger');
    await finishHexMatch(stack, tableId, p0.token, p1.token);

    const player = new Seat(stack, tableId, p1.token);
    await player.connect();
    const watch = async () => {
      const ws = new WebSocket(`${stack.apiUrl.replace(/^http/, 'ws')}/api/v1/tables/${tableId}/ws`);
      const seen: string[] = [];
      ws.addEventListener('message', (e) => seen.push(JSON.parse(String(e.data)).t));
      await new Promise((done) => ws.addEventListener('open', done, { once: true }));
      return { ws, seen, settled: async () => { while (!seen.includes('frame')) await new Promise((r) => setTimeout(r, 20)); } };
    };
    const early = await watch();
    await early.settled();

    const told = player.next((m) => m.t === 'rematch');
    const next = (await api(stack, 'POST', `/api/v1/tables/${tableId}/rematch`, { token: p0.token })).body.tableId;
    assert.equal(((await told) as { tableId: string }).tableId, next);
    const late = await watch();
    await late.settled();
    late.ws.send(JSON.stringify({ t: 'sync' }));
    await new Promise((r) => setTimeout(r, 300));
    assert.equal(early.seen.includes('rematch'), false, 'a spectator who was there');
    assert.equal(late.seen.includes('rematch'), false, 'a spectator who came later');
    for (const w of [early, late]) w.ws.close();
    player.close();

    const info = async (id: string, token?: string) => (await (await fetch(`${stack.apiUrl}/api/v1/tables/${id}`, { headers: token ? { authorization: `Bearer ${token}` } : {} })).json()) as Record<string, unknown>;
    assert.equal((await info(tableId)).rematchTableId, null);
    assert.equal((await info(tableId, 'not-a-seat')).rematchTableId, null);
    assert.equal((await info(tableId, p1.token)).rematchTableId, next);
    const nextInfo = await info(next);
    assert.equal(nextInfo.visibility, 'private');
    assert.equal('linkToken' in nextInfo, false, 'the stranger who played would otherwise hold the creator link');
    assert.equal((await api(stack, 'GET', '/api/v1/tables?visibility=public')).body.tables.length, 0);

    // Nor is it the "table with room" offered to someone who finds another table of this game full.
    const full = await createTable(stack, linkToken, 2);
    for (const name of ['Ada', 'Ben']) await join(stack, full.tableId, name);
    assert.equal((await info(full.tableId)).openTableId, null);
  });
});

if (part('seats')) test("a rematch keeps each player's seat for them, moves everyone round when asked, and carries their wins", async () => {
  await withStack(async (stack) => {
    const { linkToken } = await push(stack, `${root}/packages/games/hex`);
    const { tableId } = await createTable(stack, linkToken, 2);
    const p0 = await join(stack, tableId, 'Maya');
    const p1 = await join(stack, tableId, 'Alex');
    const info = async (id: string) => (await api(stack, 'GET', `/api/v1/tables/${id}`)).body;
    const sit = (id: string, body: object) => api(stack, 'POST', `/api/v1/tables/${id}/join`, body);
    const again = async (id: string, token: string, swap?: unknown) => (await api(stack, 'POST', `/api/v1/tables/${id}/rematch`, { token, swap })).body.tableId as string;
    assert.equal((await info(tableId)).session, null, 'no game is finished yet');
    await finishHexMatch(stack, tableId, p0.token, p1.token);
    const [winner] = (await info(tableId)).winners;
    assert.deepEqual((await info(tableId)).session, { games: 1, wins: { [winner]: 1 } });

    // Nobody else gets a kept seat: with no token, a made-up one, one from another table, or one another player sends as text.
    const other = await createTable(stack, linkToken, 2);
    const stranger = await join(stack, other.tableId, 'Sam');
    const second = await again(tableId, p0.token);
    for (const from of [undefined, 'made-up', stranger.token, { token: p1.token }, 's1']) {
      const r = await sit(second, { nickname: 'Sam', from });
      assert.deepEqual([r.status, r.body.code], [409, 'SEATS_KEPT'], JSON.stringify(from));
    }
    // The last to have joined comes first, and still has the seat they had.
    const alex = (await sit(second, { nickname: 'Alex', from: p1.token })).body;
    assert.equal(alex.seat, 's1');
    assert.equal((await sit(second, { nickname: 'Alex', from: p1.token })).body.code, 'ALREADY_SEATED');
    const maya = (await sit(second, { nickname: 'Maya', from: p0.token })).body;
    assert.equal(maya.seat, 's0');

    // The wins go with the player, not with the seat.
    await finishHexMatch(stack, second, maya.token, alex.token);
    const two = (await info(second)).session;
    assert.equal(two.games, 2);
    const third = await again(second, maya.token, true);
    const moved = await info(third);
    assert.deepEqual(moved.session, { games: 2, wins: Object.fromEntries(Object.entries(two.wins).map(([s, n]) => [s === 's0' ? 's1' : 's0', n])) });
    assert.equal(await again(second, alex.token), third, 'one rematch, whoever asks and however');
    assert.equal((await sit(third, { nickname: 'Alex', from: alex.token })).body.seat, 's0');
    assert.equal((await sit(third, { nickname: 'Maya', from: p0.token })).body.code, 'SEATS_KEPT', 'a token from two tables ago');
    assert.equal((await sit(third, { nickname: 'Maya', from: maya.token })).body.seat, 's1');
    assert.doesNotMatch(JSON.stringify((await info(third)).session), /Maya|Alex/);
  });
});

if (part('seats')) test('a signed-in player keeps their seat in the rematch on each of their devices, and it stays in their account', async () => {
  await withStack(async (stack) => {
    const { linkToken } = await push(stack, `${root}/packages/games/hex`);
    const { tableId } = await createTable(stack, linkToken, 2);
    const p0 = await join(stack, tableId, 'Maya');
    const p1 = await join(stack, tableId, 'Alex');
    await finishHexMatch(stack, tableId, p0.token, p1.token);
    const catalog = openCatalog(pathJoin(stack.dataDir, 'catalog.sqlite'));
    try {
      const [player, laptop, phone, tablet, now] = [randomUUID(), randomUUID(), randomUUID(), 'tablet'.repeat(4), Date.now()];
      const onPhone = randomUUID().replaceAll('-', '');
      const onTablet = randomUUID().replaceAll('-', '');
      assert.equal(catalog.players.claim(player, { deviceId: laptop }, { tableId, token: p0.token }, now), 'linked');
      for (const [deviceId, token] of [[phone, onPhone], [tablet, onTablet]]) assert.equal(catalog.players.open(player, { deviceId }, tableId, token, now)?.seat, 's0');

      const next = (await api(stack, 'POST', `/api/v1/tables/${tableId}/rematch`, { token: onPhone, swap: true })).body.tableId as string;
      const sit = (from: string, nickname = 'Maya') => api(stack, 'POST', `/api/v1/tables/${next}/join`, { nickname, from });
      // Both devices press at once: one seat, and a token each.
      const both = await Promise.all([sit(p0.token), sit(onPhone)]);
      assert.deepEqual(both.map((r) => [r.status, r.body.seat]), [[200, 's1'], [200, 's1']], JSON.stringify(both.map((r) => r.body.error)));
      assert.notEqual(both[0].body.token, both[1].body.token);
      assert.deepEqual(both.map((r) => catalog.players.holder(next, r.body.token)).map((h) => [h?.seat, h?.playerId, h?.deviceId]), [['s1', player, laptop], ['s1', player, phone]]);

      assert.deepEqual(catalog.players.toCloseAt(next), [], 'taking the seat cuts nobody off');

      // A device that was signed out has no kept seat, and the guest across the table is still a guest.
      catalog.players.endDevice(tablet, Date.now());
      assert.equal((await sit(onTablet)).body.code, 'SEATS_KEPT');
      const alex = (await sit(p1.token, 'Alex')).body;
      assert.equal(alex.seat, 's0');
      assert.equal(catalog.players.holder(next, alex.token)?.playerId, null);
      // The table is full now, which is no reason to keep the player's own device out.
      assert.equal((await sit(onPhone)).body.seat, 's1');
    } finally {
      catalog.close();
    }
  });
});

if (part('seats')) test('everybody keeps their figure through seat swaps, whether they chose it or not', async () => {
  await withStack(async (stack) => {
    const { linkToken } = await push(stack, `${root}/packages/games/hex`);
    const { tableId } = await createTable(stack, linkToken, 2);
    const p0 = await join(stack, tableId, 'Maya');
    const p1 = await join(stack, tableId, 'Alex');
    const sit = async (id: string, nickname: string, from: string, figure?: string) => (await api(stack, 'POST', `/api/v1/tables/${id}/join`, { nickname, from, figure })).body as { seat: string; token: string };
    const again = async (id: string, token: string, swap: boolean) => (await api(stack, 'POST', `/api/v1/tables/${id}/rematch`, { token, swap })).body.tableId as string;
    const shown = async (id: string) => {
      const { seats, seatNames, figures } = (await api(stack, 'GET', `/api/v1/tables/${id}/public-frame`)).body;
      return Object.fromEntries(seats.map((s: string) => [seatNames[s], figureOf(seats, s, figures)]));
    };
    await finishHexMatch(stack, tableId, p0.token, p1.token);
    const first = await shown(tableId);
    assert.notEqual(first.Maya, first.Alex);

    const second = await again(tableId, p0.token, true);
    const maya = await sit(second, 'Maya', p0.token);
    const alex = await sit(second, 'Alex', p1.token);
    assert.deepEqual([maya.seat, alex.seat], ['s1', 's0']);
    assert.deepEqual(await shown(second), first);

    // Again with the same seats, which are no longer the ones the figures came from. A choice made since counts for more.
    await finishHexMatch(stack, second, alex.token, maya.token);
    const third = await again(second, maya.token, false);
    await sit(third, 'Maya', maya.token);
    await sit(third, 'Alex', alex.token, 'mica');
    assert.deepEqual(await shown(third), { ...first, Alex: 'mica' });
  });
});

if (part('swaps')) test('kept seats open to anyone after ten minutes, and a wins count does not pass to whoever takes one', async () => {
  await withStack(async (stack) => {
    const { linkToken } = await push(stack, `${root}/packages/games/hex`);
    const { tableId } = await createTable(stack, linkToken, 2);
    const p0 = await join(stack, tableId, 'Maya');
    const p1 = await join(stack, tableId, 'Alex');
    await finishHexMatch(stack, tableId, p0.token, p1.token);
    const next = (await api(stack, 'POST', `/api/v1/tables/${tableId}/rematch`, { token: p0.token })).body.tableId as string;
    const db = new DatabaseSync(pathJoin(stack.dataDir, 'catalog.sqlite'));
    const age = (minutes: number) => db.prepare('UPDATE tables SET created = ? WHERE table_id = ?').run(Date.now() - minutes * 60_000, next);
    const sit = (body: object) => api(stack, 'POST', `/api/v1/tables/${next}/join`, body);
    db.prepare('UPDATE tables SET session = ? WHERE table_id = ?').run(JSON.stringify({ games: 3, wins: { s0: 2, s1: 1 } }), next);
    try {
      // Someone who finds another table full is sent only where they can sit.
      const full = await createTable(stack, linkToken, 2);
      for (const name of ['Kim', 'Lee']) await join(stack, full.tableId, name);
      const elsewhere = async () => (await api(stack, 'GET', `/api/v1/tables/${full.tableId}`)).body.openTableId;
      age(9);
      assert.equal((await sit({ nickname: 'Sam' })).body.code, 'SEATS_KEPT');
      assert.equal(await elsewhere(), null);
      age(11);
      assert.equal(await elsewhere(), next);
      const sam = (await sit({ nickname: 'Sam' })).body;
      assert.equal(sam.seat, 's0');
      assert.deepEqual((await api(stack, 'GET', `/api/v1/tables/${next}`)).body.session, { games: 3, wins: { s1: 1 } });
      // Maya comes back late, to find hers gone, and gets the one that is left.
      assert.equal((await sit({ nickname: 'Maya', from: p0.token })).body.seat, 's1');
      assert.equal((await sit({ nickname: 'Alex', from: p1.token })).status, 409);
    } finally {
      db.close();
    }
  });
});

if (part('swaps')) test('a swap moves the bots too, and a bot that takes a seat does not take its wins', async () => {
  await withStack(async (stack) => {
    const { linkToken } = await push(stack, `${root}/packages/games/terraces`);
    const { tableId } = await createTable(stack, linkToken, 3, [1, 2]);
    const { token } = await join(stack, tableId, 'Maya');
    const me = new Seat(stack, tableId, token);
    let frame = await me.connect();
    for (let n = 0; !frame.outcome; n++) {
      assert.ok(n < 400, 'the match ended');
      if (!frame.legalMoves.length) {
        frame = ((await me.next((m) => m.t === 'frame')) as { frame: typeof frame }).frame;
        continue;
      }
      const moved = me.next((m) => m.t === 'frame' && m.frame.seq > frame.seq);
      me.send({ t: 'move', move: frame.legalMoves[0], clientMoveId: `m${n}` });
      frame = ((await moved) as { frame: typeof frame }).frame;
    }
    me.close();
    const next = (await api(stack, 'POST', `/api/v1/tables/${tableId}/rematch`, { token, swap: true })).body.tableId;
    const read = async () => (await api(stack, 'GET', `/api/v1/tables/${next}`)).body;
    assert.deepEqual((await read()).seats.map((s: { bot: boolean }) => s.bot), [true, false, true]);
    // The bots that sat second and third sit third and first, and look as they did.
    const seated = async (id: string) => (await api(stack, 'GET', `/api/v1/tables/${id}/public-frame`)).body;
    const [was, is] = [await seated(tableId), await seated(next)];
    assert.deepEqual(['s2', 's0'].map((s) => figureOf(is.seats, s, is.figures)), ['s1', 's2'].map((s) => figureOf(was.seats, s, was.figures)));
    const seat = (await api(stack, 'POST', `/api/v1/tables/${next}/join`, { nickname: 'Maya', from: token })).body;
    assert.equal(seat.seat, 's1');
    const before = (await read()).session.wins;
    assert.equal((await api(stack, 'POST', `/api/v1/tables/${next}/leave`, { token: seat.token })).status, 200);
    // Only bots are left, so they play on to the end and that game counts too.
    const { s1: _, ...expected } = before;
    const after = await read();
    for (const w of after.winners ?? []) expected[w] = (expected[w] ?? 0) + 1;
    assert.deepEqual(after.session.wins, expected);
  });
});

if (part('swaps')) test('a rematch opened by its link still gives a returning player their seat, and everyone is told of a swap', async () => {
  await withStack(async (stack) => {
    const { linkToken } = await push(stack, `${root}/packages/games/hex`);
    const b = await browser();
    try {
      const finished = async () => {
        const { tableId, joinUrl } = await createTable(stack, linkToken, 2);
        const maya = await join(stack, tableId, 'Maya');
        const page = await (await b.newContext({ viewport: { width: 390, height: 844 } })).newPage();
        await page.goto(joinUrl);
        await page.locator('input[name=nickname]').fill('Alex');
        await page.locator('[data-testid=join]').click();
        await page.locator('[data-testid=seat-view][data-seq]').waitFor();
        await finishHexMatch(stack, tableId, maya.token, await page.evaluate(() => Reflect.get(window, '__bgcToken') as string));
        await page.locator('[data-testid=summary-swap]').waitFor();
        const again = async (swap: boolean) => (await api(stack, 'POST', `/api/v1/tables/${tableId}/rematch`, { token: maya.token, swap })).body;
        return { tableId, page, again };
      };

      const one = await finished();
      const opened = await one.again(true);
      assert.equal(opened.swapped, true);
      await one.page.locator('[data-testid=summary-seats]', { hasText: 'Seats swapped' }).waitFor();
      assert.equal(await one.page.locator('[data-testid=summary-swap]').count(), 0);
      assert.ok(await one.page.locator('[data-testid=summary-rematch]').evaluate((el) => {
        const { x, y, width } = el.getBoundingClientRect();
        return el.contains(document.elementFromPoint(x + width / 2, y + 4));
      }), 'the banner does not cover the end screen');
      assert.equal(await one.page.locator('.rematch-banner').isVisible(), false, 'nor does it show through from behind');
      if (process.env.BGC_SWAPPED_SCREENSHOT) await one.page.screenshot({ path: process.env.BGC_SWAPPED_SCREENSHOT });
      await one.page.locator('[data-testid=summary-close]').click();
      await one.page.locator('[data-testid=rematch-banner]', { hasText: 'Maya started a rematch, seats swapped' }).waitFor();
      // The link, in the same browser, and under another name.
      const known = (await api(stack, 'GET', `/api/v1/tables/${opened.tableId}`)).body;
      assert.equal(known.rematchOf, one.tableId.slice(0, 8));
      assert.ok(!JSON.stringify(known).includes(one.tableId), 'whoever has the new link is not given the old table');
      await one.page.goto(`${stack.shellUrl}/t/${opened.tableId}`);
      await one.page.locator('input[name=nickname]').fill('Lex');
      await one.page.locator('[data-testid=join]').click();
      await one.page.locator('[data-testid=waiting-lobby]').waitFor();
      const now = (await api(stack, 'GET', `/api/v1/tables/${opened.tableId}`)).body.seats;
      assert.deepEqual(now.map((s: { nickname: string | null }) => s.nickname), ['Lex', null], 'Alex had s1, and the swap made it s0');

      // Maya opens the next one while Alex presses Swap seats: Alex is told before going there.
      const two = await finished();
      await two.page.route('**/rematch', async (route) => {
        await two.again(false);
        await route.continue();
      }, { times: 1 });
      await drawn(two.page);
      await two.page.locator('[data-testid=summary-swap]').click();
      await two.page.locator('[data-testid=message]', { hasText: 'The rematch already started with the same seats' }).waitFor();
      if (process.env.BGC_SWAPPED_SCREENSHOT) await two.page.screenshot({ path: process.env.BGC_SWAPPED_SCREENSHOT.replace('.png', '-late.png') });
      assert.ok(two.page.url().includes(two.tableId));
      await two.page.locator('[data-testid=summary-rematch]', { hasText: 'Join rematch' }).click();
      await two.page.waitForURL((u) => !u.pathname.includes(two.tableId));
      await two.page.locator('[data-testid=waiting-lobby]').waitFor();
    } finally {
      await b.close();
    }
  });
});

if (part('swaps')) test('browser rematch broadcasts live banner, joins in one click with saved nickname, survives reload, and preserves shared mode', async () => {
  await withStack(async (stack) => {
    const { linkToken } = await push(stack, `${root}/packages/games/hex`);
    const { tableId, joinUrl } = await createTable(stack, linkToken, 2);
    const b = await browser();
    try {
      const ctxMaya = await b.newContext({ viewport: { width: 1280, height: 800 } });
      const ctxAlex = await b.newContext({ viewport: { width: 1280, height: 800 } });
      const pageMaya = await ctxMaya.newPage();
      const pageAlex = await ctxAlex.newPage();

      await pageMaya.goto(joinUrl);
      await pageMaya.locator('input[name=nickname]').fill('Maya');
      await pageMaya.locator('[data-testid=join]').click();
      await pageMaya.locator('[data-testid=seated]').waitFor();

      await pageAlex.goto(joinUrl);
      await pageAlex.locator('input[name=nickname]').fill('Alex');
      await pageAlex.locator('[data-testid=join]').click();
      await pageAlex.locator('[data-testid=seated]').waitFor();

      const mayaToken = await pageMaya.evaluate(() => Reflect.get(window, '__bgcToken') as string);
      const alexToken = await pageAlex.evaluate(() => Reflect.get(window, '__bgcToken') as string);

      // Finish the match over the wire so both browsers immediately see the end-of-game state.
      await finishHexMatch(stack, tableId, mayaToken, alexToken);
      await pageMaya.locator('[data-testid=summary-rematch]').waitFor();
      await pageAlex.locator('[data-testid=rematch]').waitFor();

      // Maya clicks Rematch and lands in the new table.
      await pageMaya.locator('[data-testid=summary-rematch]').click();
      await pageMaya.waitForURL((u) => u.pathname.startsWith('/t/') && !u.pathname.includes(tableId));
      await pageMaya.locator('[data-testid=seated]').waitFor();
      const nextTableId = new URL(pageMaya.url()).pathname.split('/').at(-1)!;

      // Without refreshing, Alex's summary offers the rematch and keeps the rating; the banner waits until it closes.
      const banner = pageAlex.locator('[data-testid=rematch-banner]');
      await banner.waitFor({ state: 'attached', timeout: 3000 });
      assert.equal((await pageAlex.locator('[data-testid=rematch]').textContent())?.trim(), 'Join rematch');
      await pageAlex.locator('[data-testid=feedback-form]').waitFor();
      assert.equal((await pageAlex.locator('[data-testid=summary-rematch]').textContent())?.trim(), 'Join rematch');
      await pageAlex.locator('[data-testid=summary-close]').click();
      await banner.waitFor({ timeout: 3000 });
      assert.match(await banner.textContent() ?? '', /Maya started a rematch/);

      // Verify immersive viewport does not scroll and banner does not overlap the top header bar.
      const layout = await pageAlex.evaluate(() => {
        const top = document.querySelector('header.top')!.getBoundingClientRect();
        const bRect = document.querySelector('[data-testid=rematch-banner]')!.getBoundingClientRect();
        const docScroll = document.documentElement.scrollHeight - document.documentElement.clientHeight;
        return { topBottom: top.bottom, bannerTop: bRect.top, docScroll };
      });
      assert.ok(layout.bannerTop >= layout.topBottom - 1, `banner (${layout.bannerTop}) must not cover top bar (${layout.topBottom})`);
      assert.ok(layout.docScroll <= 1, `immersive viewport must not scroll (overflow ${layout.docScroll}px)`);

      // Capture screenshot for visual verification if requested via env var.
      if (process.env.BGC_REMATCH_SCREENSHOT) {
        await pageAlex.screenshot({ path: process.env.BGC_REMATCH_SCREENSHOT });
      }

      // Dismiss hides the banner while keeping the header Join rematch button intact.
      await pageAlex.locator('[data-testid=rematch-dismiss]').click();
      assert.equal(await banner.count(), 0);
      assert.equal((await pageAlex.locator('[data-testid=rematch]').textContent())?.trim(), 'Join rematch');

      // Reloading the finished table still shows the rematch banner and Join rematch button.
      await pageAlex.reload();
      await pageAlex.locator('[data-testid=summary-close]').click();
      await pageAlex.locator('[data-testid=rematch-banner]', { hasText: 'Maya started a rematch' }).waitFor();
      assert.equal((await pageAlex.locator('[data-testid=rematch]').textContent())?.trim(), 'Join rematch');

      // Alex joins the rematch in one click without seeing the manual Join form.
      await pageAlex.locator('[data-testid=rematch-join]').click();
      await pageAlex.waitForURL((u) => u.pathname === `/t/${nextTableId}`);
      await pageAlex.locator('[data-testid=seated]').waitFor();
      assert.equal(await pageAlex.locator('[data-testid=join]').count(), 0);

      const savedSeat = await pageAlex.evaluate((id) => {
        const all = JSON.parse(localStorage.getItem('bgc:seats') ?? '{}');
        return all[id];
      }, nextTableId);
      assert.ok(savedSeat?.token, 'Alex seat token saved to localStorage[bgc:seats]');
      assert.equal(savedSeat.nickname, 'Alex');

      await ctxMaya.close();
      await ctxAlex.close();

      // Shared-device (?shared=1) rematch creates a single linked table and navigates with ?shared=1 without auto-seating.
      const sharedTable = await createTable(stack, linkToken, 2);
      const ctxShared = await b.newContext({ viewport: { width: 1280, height: 800 } });
      const pageShared = await ctxShared.newPage();
      await pageShared.goto(`${sharedTable.joinUrl}?shared=1`);
      const choose = pageShared.getByRole('button', { name: 'Choose private seat' });
      const sharedTokens: string[] = [];
      for (const [idx, name] of ['West', 'East'].entries()) {
        await choose.click();
        await pageShared.getByRole('button', { name: 'Add a seat on this device' }).click();
        await pageShared.getByRole('textbox', { name: 'Nickname' }).fill(name);
        await pageShared.getByRole('button', { name: 'Take a seat' }).click();
        await pageShared.getByRole('button', { name: 'Open my seat' }).click();
        await pageShared.locator(idx === 0 ? '[data-testid=waiting-lobby]' : '[data-testid=seat-view][data-seq]').waitFor();
        sharedTokens.push(await pageShared.evaluate(() => Reflect.get(window, '__bgcToken') as string));
        await pageShared.getByRole('button', { name: 'Seal & show public table' }).click();
        await pageShared.locator(idx === 0 ? '[data-testid=waiting-lobby]' : '[data-testid=seat-view][data-seq]').waitFor();
      }
      await finishHexMatch(stack, sharedTable.tableId, sharedTokens[0], sharedTokens[1]);
      await pageShared.locator('[data-testid=summary-rematch]').waitFor();
      await pageShared.locator('[data-testid=summary-rematch]').click();
      await pageShared.waitForURL((u) => u.pathname.startsWith('/t/') && !u.pathname.includes(sharedTable.tableId) && u.searchParams.get('shared') === '1');
      const sharedNextId = new URL(pageShared.url()).pathname.split('/').at(-1)!;
      const sharedParent = await api(stack, 'GET', `/api/v1/tables/${sharedTable.tableId}`);
      assert.equal(sharedParent.body.rematchTableId, sharedNextId);
      const sharedLocalStorage = await pageShared.evaluate((id) => JSON.parse(localStorage.getItem('bgc:seats') ?? '{}')[id] ?? null, sharedNextId);
      assert.equal(sharedLocalStorage, null, 'shared-device rematch does not auto-seat one browser token');
      // Everyone on the device is in the rematch already, in their own seat.
      const sharedNext = await api(stack, 'GET', `/api/v1/tables/${sharedNextId}`);
      assert.deepEqual(sharedNext.body.seats.map((s: { nickname: string }) => s.nickname), ['West', 'East']);
      await choose.click();
      for (const name of ['West', 'East']) await pageShared.getByRole('button', { name, exact: true }).waitFor();

      // A shared device that comes by the link: whoever gives the name they had gets their seat.
      const third = (await api(stack, 'POST', `/api/v1/tables/${sharedNextId}/rematch`, { token: sharedTokens[0] })).status;
      assert.equal(third, 403, 'a token from the last table is not one from this');
      const tokens = await pageShared.evaluate((id) => (JSON.parse(sessionStorage.getItem(`bgc:shared:${id}`) ?? localStorage.getItem(`bgc:shared:${id}`)!) as { token: string }[]).map((s) => s.token), sharedNextId);
      await finishHexMatch(stack, sharedNextId, tokens[0], tokens[1]);
      const byLink = (await api(stack, 'POST', `/api/v1/tables/${sharedNextId}/rematch`, { token: tokens[0] })).body.tableId;
      await pageShared.goto(`${stack.shellUrl}/t/${byLink}?shared=1`);
      await choose.click();
      await pageShared.getByRole('button', { name: 'Add a seat on this device' }).click();
      await pageShared.getByRole('textbox', { name: 'Nickname' }).fill('east');
      await pageShared.getByRole('button', { name: 'Take a seat' }).click();
      await pageShared.getByRole('button', { name: 'Open my seat' }).waitFor();
      assert.deepEqual((await api(stack, 'GET', `/api/v1/tables/${byLink}`)).body.seats.map((s: { nickname: string | null }) => s.nickname), [null, 'east']);
      await ctxShared.close();
    } finally {
      await b.close();
    }
  });
});
