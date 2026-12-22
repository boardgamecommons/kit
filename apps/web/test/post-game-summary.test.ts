// End-to-end verification of post-game summary modal (Hearts with scores & Hex without scores) and /queue Completed section.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { Seat, api, browser, createTable, push, root, withStack, type Stack } from '../../../checks/lib.ts';

async function playOut(stack: Stack, tableId: string, token: string) {
  const s = new Seat(stack, tableId, token);
  let f = await s.connect();
  for (let i = 0; !f.outcome; i++) {
    assert.ok(i < 400, 'the match ended');
    s.send({ t: 'move', move: f.legalMoves[0], clientMoveId: `m${i}` });
    f = await s.frameAtLeast(f.seq + 1, 30_000);
  }
  s.close();
  return f;
}

test('finished Hearts and Hex matches persist scores, open post-game summary modal, and show result badges in /queue', async () => {
  await withStack(async (stack) => {
    const hearts = await push(stack, `${root}/packages/games/hearts`);
    const hex = await push(stack, `${root}/packages/games/hex`);

    const heartsTable = await createTable(stack, hearts.linkToken, 4, [1, 2, 3]);
    const hexTable = await createTable(stack, hex.linkToken, 2, [1]);

    const b = await browser();
    try {
      const ctx = await b.newContext({ viewport: { width: 1280, height: 800 } });
      const page = await ctx.newPage();

      // Join Hearts table and play it to completion over WS.
      await page.goto(heartsTable.joinUrl);
      await page.locator('input[name=nickname]').fill('Alex');
      await page.locator('[data-testid=join]').click();
      await page.locator('[data-testid=seat-view]').waitFor();
      const heartsToken = await page.evaluate(() => (window as any).__bgcToken as string);
      await playOut(stack, heartsTable.tableId, heartsToken);

      // 1. Verify GET /api/v1/tables/:id returns winners, scores, moves, endedAt, and durationMs.
      const heartsApi = await api(stack, 'GET', `/api/v1/tables/${heartsTable.tableId}`);
      assert.equal(heartsApi.status, 200);
      assert.equal(heartsApi.body.ended, true);
      assert.ok(Array.isArray(heartsApi.body.winners) && heartsApi.body.winners.length >= 1);
      assert.ok(heartsApi.body.scores && typeof heartsApi.body.scores.s0 === 'number');
      assert.ok(typeof heartsApi.body.moves === 'number' && heartsApi.body.moves > 0);
      assert.ok(typeof heartsApi.body.endedAt === 'number');
      assert.ok(typeof heartsApi.body.durationMs === 'number' && heartsApi.body.durationMs >= 0);

      // 2. Post-game summary modal automatically opens with ranked standings, scores, move count, duration, rating, and Rematch.
      const modal = page.locator('[data-testid=post-game-summary]');
      await modal.waitFor();
      assert.equal(await modal.getAttribute('role'), 'dialog');
      assert.equal(await modal.getAttribute('aria-modal'), 'true');
      assert.match((await page.locator('[data-testid=summary-meta]').textContent()) ?? '', /\d+ moves · .*Hearts/);
      assert.equal(await page.locator('[data-testid=summary-standings] th').count(), 3, 'Rank, Player, Score columns');
      const winnerSeat = heartsApi.body.winners[0] as string;
      assert.equal(await page.locator(`[data-testid=standing-${winnerSeat}]`).getAttribute('data-rank'), '1');
      assert.equal(await page.locator(`[data-testid=standing-${winnerSeat}]`).getAttribute('data-winner'), 'true');
      assert.ok(await page.locator('[data-testid=feedback-form]').isVisible());
      assert.ok(await page.locator('[data-testid=summary-rematch]').isVisible());

      if (process.env.BGC_SUMMARY_DESKTOP_SCREENSHOT) {
        await page.screenshot({ path: process.env.BGC_SUMMARY_DESKTOP_SCREENSHOT });
      }

      // 3. Escape closes modal and restores focus to View summary; clicking View summary reopens it.
      await page.keyboard.press('Escape');
      await modal.waitFor({ state: 'hidden' });
      const focusedTestId = await page.evaluate(() => document.activeElement?.getAttribute('data-testid'));
      assert.equal(focusedTestId, 'view-summary', 'focus returns to View summary button');
      await page.locator('[data-testid=view-summary]').click();
      await modal.waitFor();
      await page.locator('[data-testid=summary-inspect]').click();
      await modal.waitFor({ state: 'hidden' });

      // 4. Join Hex (no Outcome.scores) and play it to completion; verify clean summary without Score column.
      await page.goto(hexTable.joinUrl);
      await page.locator('input[name=nickname]').fill('Alex');
      await page.locator('[data-testid=join]').click();
      await page.locator('[data-testid=seat-view]').waitFor();
      const hexToken = await page.evaluate(() => (window as any).__bgcToken as string);
      await playOut(stack, hexTable.tableId, hexToken);

      await modal.waitFor();
      assert.equal(await page.locator('[data-testid=summary-standings] th').count(), 2, 'No empty Score column for Hex');
      assert.doesNotMatch((await modal.textContent()) ?? '', /undefined|NaN/i);

      // 5. Visit /queue: completed tables appear in Completed section with result badges and Hearts score.
      await page.goto(`${stack.shellUrl}/queue`);
      const completed = page.locator('[data-testid=queue-completed]');
      await completed.waitFor();
      const heartsRow = completed.locator(`[data-testid=queue-item][data-table-id="${heartsTable.tableId}"]`);
      const hexRow = completed.locator(`[data-testid=queue-item][data-table-id="${hexTable.tableId}"]`);
      await heartsRow.waitFor();
      await hexRow.waitFor();

      const heartsBadge = (await heartsRow.locator('[data-testid=queue-outcome-badge]').textContent())?.trim();
      const hexBadge = (await hexRow.locator('[data-testid=queue-outcome-badge]').textContent())?.trim();
      assert.match(heartsBadge ?? '', /^(Win|Shared win|Loss)$/);
      assert.match(hexBadge ?? '', /^(Win|Shared win|Loss)$/);
      assert.equal(
        (await heartsRow.locator('[data-testid=queue-score]').textContent())?.trim(),
        `${heartsApi.body.scores.s0} pts`,
      );
      assert.equal(await hexRow.locator('[data-testid=queue-score]').count(), 0);

      if (process.env.BGC_QUEUE_SCREENSHOT) {
        await page.screenshot({ path: process.env.BGC_QUEUE_SCREENSHOT });
      }

      // 6. Verify mobile viewport layout on Hearts summary modal too.
      if (process.env.BGC_SUMMARY_MOBILE_SCREENSHOT) {
        await page.setViewportSize({ width: 375, height: 812 });
        await page.goto(heartsTable.joinUrl);
        await modal.waitFor();
        await page.screenshot({ path: process.env.BGC_SUMMARY_MOBILE_SCREENSHOT });
      }

      await ctx.close();
    } finally {
      await b.close();
    }
  });
});
