// T-5: reconnect and refresh restore the exact seat view. Acceptance: zero lost moves across 100 forced disconnects.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { Seat, browser, createTable, join, push, root, confirmMove, waitSeq, waitYourTurn, withStack } from './lib.ts';

test('100 moves, each followed at once by a dropped socket: every move lands exactly once and views match', async () => {
  await withStack(async (stack) => {
    const { linkToken } = await push(stack, `${root}/packages/games/hearts`);
    const { tableId } = await createTable(stack, linkToken, 4);
    const tokens = await Promise.all(['n', 'e', 's', 'w'].map(async (n) => (await join(stack, tableId, n)).token));
    const sent: string[] = [];
    let lastSeq = -1;
    for (let i = 0; sent.length < 100; i++) {
      assert.ok(i < 400, 'game ended or stalled before 100 moves');
      // Find a seat that may move, from a fresh connection.
      let mover: Seat | undefined;
      let frame: any;
      for (const token of tokens) {
        const s = new Seat(stack, tableId, token);
        const f = await s.connect();
        if (!mover && f.activeSeats.includes(f.seat!) && f.legalMoves.length) {
          mover = s;
          frame = f;
        } else s.close();
      }
      assert.ok(mover, 'someone can move');
      assert.ok(frame.seq >= lastSeq);
      const id = `m-${sent.length}`;
      mover!.send({ t: 'move', move: frame.legalMoves[0], clientMoveId: id });
      mover!.close(); // forced disconnect straight after sending, before any reply
      sent.push(id);
      // Reconnect; if the move did not arrive, the client resends the same id, as the real client does.
      const again = new Seat(stack, tableId, mover!.token);
      let f2 = await again.connect();
      if (f2.seq === frame.seq) {
        again.send({ t: 'move', move: frame.legalMoves[0], clientMoveId: id });
        f2 = ((await again.next((m) => m.t === 'frame' && m.frame.seq > frame.seq)) as any).frame;
      }
      // A duplicate resend must be a no-op.
      again.send({ t: 'move', move: frame.legalMoves[0], clientMoveId: id });
      again.send({ t: 'sync' });
      const synced = ((await again.next((m) => m.t === 'frame' && m.frame.seq >= f2.seq)) as any).frame;
      assert.equal(synced.seq, f2.seq, `resent ${id} was applied twice`);
      // The reconnected view equals a third, independent connection's view.
      const witness = new Seat(stack, tableId, mover!.token);
      assert.deepEqual(await witness.connect(), synced);
      witness.close();
      again.close();
      lastSeq = synced.seq;
    }
    const replay = await fetch(`${stack.apiUrl}/api/v1/tables/${tableId}/log`).then((r) => r.json());
    const ids = (replay.log as any[]).map((e) => e.clientMoveId).filter((x: string) => x?.startsWith('m-'));
    assert.deepEqual(ids, sent, 'every move landed once, in order');
  });
});

test('refreshing the page restores the same seat view', async () => {
  await withStack(async (stack) => {
    const { linkToken } = await push(stack, `${root}/packages/games/hearts`);
    const { joinUrl } = await createTable(stack, linkToken, 4, [1, 2, 3]);
    const b = await browser();
    try {
      const page = await b.newPage();
      await page.goto(joinUrl);
      await page.locator('input[name=nickname]').fill('refresh');
      await page.locator('[data-testid=join]').click();
      await page.locator('[data-testid=seated]').waitFor();
      for (let i = 0; i < 3; i++) {
        // Wait until the bots are done and the table waits on this seat, so nothing moves during the reload.
        await waitYourTurn(page);
        await page.frameLocator('iframe[data-testid=game-frame]').locator('[data-trick-hold="true"]').waitFor({ state: 'detached', timeout: 3000 }).catch(() => {});
        const seq = await page.locator('[data-testid=seat-view]').getAttribute('data-seq');
        // The table itself. The last move, said aloud beside it, is news and is not said again.
        const board = await page.frameLocator('iframe[data-testid=game-frame]').locator('.table').innerText();
        await page.reload();
        await page.locator(`[data-testid=seat-view][data-seq="${seq}"]`).waitFor();
        assert.equal(await page.frameLocator('iframe[data-testid=game-frame]').locator('.table').innerText(), board);
        // Move on, so the next refresh restores a different state.
        const cards = page.frameLocator('iframe[data-testid=game-frame]').locator('[data-move-index]');
        await cards.first().click();
        for (let k = 1; k < 3 && (await page.locator('[data-testid=confirm-move]').isDisabled()); k++) {
          await cards.first().click();
        }
        await confirmMove(page);
        await waitSeq(page, Number(seq) + 1, Infinity);
      }
    } finally {
      await b.close();
    }
  });
});

test('the browser client loses its connection right after 20 confirmed moves and every move lands exactly once', async () => {
  await withStack(async (stack) => {
    const { linkToken } = await push(stack, `${root}/packages/games/hearts`);
    const { tableId, joinUrl } = await createTable(stack, linkToken, 4, [1, 2, 3]);
    const b = await browser();
    try {
      const ctx = await b.newContext();
      const page = await ctx.newPage();
      const cdp = await ctx.newCDPSession(page);
      await page.goto(joinUrl);
      await page.locator('input[name=nickname]').fill('flaky');
      await page.locator('[data-testid=join]').click();
      await page.locator('[data-testid=seated]').waitFor();
      const seqNow = async () => Number(await page.locator('[data-testid=seat-view]').getAttribute('data-seq'));
      const confirmed = 20;
      for (let i = 0; i < confirmed; i++) {
        await waitYourTurn(page);
        const before = await seqNow();
        const cards = page.frameLocator('iframe[data-testid=game-frame]').locator('[data-move-index]');
        await cards.first().click();
        for (let k = 1; k < 3 && (await page.locator('[data-testid=confirm-move]').isDisabled()); k++) {
          await cards.first().click();
        }
        await confirmMove(page);
        // Cut the line at once: half the time the browser goes offline, half the time the whole runtime restarts.
        if (i % 2 === 0) {
          await cdp.send('Network.emulateNetworkConditions', { offline: true, latency: 0, downloadThroughput: -1, uploadThroughput: -1 });
          await page.waitForTimeout(400);
          await cdp.send('Network.emulateNetworkConditions', { offline: false, latency: 0, downloadThroughput: -1, uploadThroughput: -1 });
        } else {
          await stack.restart();
        }
        await waitSeq(page, before + 1, Infinity);
      }
      const { log } = await fetch(`${stack.apiUrl}/api/v1/tables/${tableId}/log`).then((r) => r.json());
      const mine = (log as any[]).filter((e) => e.seat === 's0');
      assert.equal(mine.length, confirmed, `confirmed ${confirmed} moves, the room logged ${mine.length}`);
      assert.equal(new Set(mine.map((e) => e.clientMoveId)).size, confirmed, 'no move was applied twice');
    } finally {
      await b.close();
    }
  });
});
