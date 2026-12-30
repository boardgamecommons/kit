// T-2 (proxy): live and async play; "Your turn" queue across several tables; one-click rematch.
// Acceptance: a tester plays 3 async tables over 3 days.
// Proxy: three "days" are three full stack restarts (every room evicted and woken from storage); no real days pass.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { Seat, browser, confirmMove, createTable, join, push, root, waitSeq, withStack } from './lib.ts';

test('a tester works through a Your-turn queue on 3 async Hex tables across 3 restarts, then rematches', async () => {
  await withStack(async (stack) => {
    const { linkToken } = await push(stack, `${root}/packages/games/hex`);
    const b = await browser();
    try {
      let storage: any = undefined;
      const tables: string[] = [];
      const opponents: { tableId: string; token: string }[] = [];
      const ctx0 = await b.newContext();
      const page0 = await ctx0.newPage();
      for (let i = 0; i < 3; i++) {
        const { tableId, joinUrl } = await createTable(stack, linkToken, 2);
        await page0.goto(joinUrl);
        await page0.locator('input[name=nickname]').fill('tester');
        await page0.locator('[data-testid=join]').click();
        await page0.locator('[data-testid=seated]').waitFor();
        tables.push(tableId);
        opponents.push({ tableId, token: (await join(stack, tableId, `opp${i}`)).token });
      }
      storage = await ctx0.storageState();
      await ctx0.close();

      const movesByTable = new Map(tables.map((t) => [t, 0]));
      for (let day = 1; day <= 3; day++) {
        const ctx = await b.newContext({ storageState: storage });
        const page = await ctx.newPage();
        await page.goto(`${stack.shellUrl}/queue`);
        // The queue shows ready tables while the other rooms are still waking up.
        await page.getByTestId('queue-item').first().waitFor();
        await page.locator('.queue-row[data-state="checking"]').first().waitFor({ state: 'detached' });
        const mine = page.locator('[data-testid=queue-item][data-your-turn=true]');
        assert.equal(await mine.count(), 3, `day ${day}: all three tables wait on the tester`);
        for (const tableId of tables) {
          await page.goto(`${stack.shellUrl}/queue`);
          await page.locator(`[data-testid=queue-item][data-table-id="${tableId}"]`).click();
          const view = page.locator('[data-testid=seat-view]');
          await view.waitFor();
          const before = Number(await view.getAttribute('data-seq'));
          await page.frameLocator('iframe[data-testid=game-frame]').locator('[data-move-index]').first().click();
          await confirmMove(page);
          await page.waitForFunction((s) => Number(document.querySelector('[data-testid=seat-view]')?.getAttribute('data-seq')) > s, before);
          movesByTable.set(tableId, movesByTable.get(tableId)! + 1);
        }
        storage = await ctx.storageState();
        await ctx.close();
        // The opponents answer later in the day, from their own devices.
        for (const o of opponents) {
          const seat = new Seat(stack, o.tableId, o.token);
          const frame = await seat.connect();
          assert.ok(frame.legalMoves.length, 'opponent to move');
          seat.send({ t: 'move', move: frame.legalMoves[0], clientMoveId: `opp-${day}-${o.tableId}` });
          await seat.next((m) => m.t === 'frame' && m.frame.seq > frame.seq);
          seat.close();
        }
        await stack.restart();
      }
      for (const [t, n] of movesByTable) assert.equal(n, 3, `table ${t} got a tester move every day`);

      // Finish table 1 over the wire, then rematch from the browser in one click.
      const ctx = await b.newContext({ storageState: storage });
      const page = await ctx.newPage();
      await page.goto(`${stack.shellUrl}/queue`);
      await page.locator(`[data-testid=queue-item][data-table-id="${tables[0]}"]`).click();
      const opp = new Seat(stack, tables[0], opponents[0].token);
      let f = await opp.connect();
      for (let i = 0; i < 200 && !f.outcome; i++) {
        if (f.activeSeats.includes(f.seat!)) {
          opp.send({ t: 'move', move: f.legalMoves[0], clientMoveId: `fin-${i}` });
        } else {
          await waitSeq(page, f.seq); // act on the position the tester sees, not the one the opponent's socket has
          await page.frameLocator('iframe[data-testid=game-frame]').locator('[data-move-index]').first().click();
          await confirmMove(page);
        }
        f = ((await opp.next((m) => m.t === 'frame' && m.frame.seq > f.seq)) as any).frame;
      }
      opp.close();
      assert.ok(f.outcome, 'table 1 finished');
      await page.locator('[data-testid=summary-rematch]').click();
      await page.waitForURL((u) => !u.toString().includes(tables[0]));
      await page.locator('[data-testid=seated]').waitFor();
      await ctx.close();
    } finally {
      await b.close();
    }
  });
});
