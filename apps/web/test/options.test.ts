// Game options in the shell, on a real host: folded away where a table is set up, then said wherever the table is.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { api, browser, openDrawer, push, root, withStack } from '../../../checks/lib.ts';

test('options stay folded, are set by keyboard, and are said on the invite, at the table, in the result and in the replay', async () => {
  await withStack(async (stack) => {
    const { linkToken } = await push(stack, `${root}/packages/games/hex`);
    const b = await browser();
    try {
      const page = await b.newPage({ viewport: { width: 390, height: 844 } });
      await page.goto(`${stack.shellUrl}/g/${linkToken}`);
      const fold = page.locator('[data-testid=options]');
      await fold.waitFor();
      assert.equal(await fold.evaluate((d: any) => d.open), false, 'closed until someone opens it');
      assert.equal(await page.locator('[data-testid=option-size]').isVisible(), false);
      assert.equal(await page.locator('[data-testid=options-changed]').count(), 0);

      await fold.locator('summary').focus();
      await page.keyboard.press('Enter');
      await page.keyboard.press('Tab');
      assert.equal(await page.evaluate(() => document.activeElement?.id), 'option-size');
      assert.deepEqual(await page.locator('[data-testid=option-size] option').allTextContents(), ['7', '9', '11', '13']);
      await page.locator('[data-testid=option-size]').selectOption('7');
      assert.equal(await page.locator('[data-testid=options-changed]').textContent(), 'Board size 7');

      // A friend with the link reads what they are joining before they sit down.
      await page.locator('#nickname').fill('Maya');
      await page.locator('button:has-text("Start table")').click();
      await page.waitForURL(/\/t\//);
      const tableId = new URL(page.url()).pathname.split('/').at(-1)!;
      assert.equal(await page.locator('[data-testid=waiting-lobby] [data-testid=table-options]').textContent(), 'Board size 7');
      const friend = await (await b.newContext()).newPage();
      await friend.goto(`${stack.shellUrl}/t/${tableId}`);
      assert.equal(await friend.locator('[data-testid=arrival] [data-testid=table-options]').textContent(), 'Board size 7');
      await friend.close();

      // The rules really got it.
      const log = async (id: string) => (await api(stack, 'GET', `/api/v1/tables/${id}/replay`)).body;
      const all = await api(stack, 'POST', '/api/v1/tables', { linkToken, seats: 2, bots: [0, 1], options: { size: 7 } });
      for (let i = 0; i < 100 && !(await log(all.body.tableId)).finalHash; i++) await new Promise((r) => setTimeout(r, 200));
      const replay = await log(all.body.tableId);
      assert.deepEqual(replay.options, { size: 7 });
      assert.ok(replay.log.length <= 50, 'a 7×7 board holds 49 stones and one swap');

      await page.goto(`${stack.shellUrl}/t/${all.body.tableId}?watch=1`);
      await page.locator('[data-testid=post-game-summary]').waitFor();
      assert.match((await page.locator('[data-testid=post-game-summary]').textContent())!, /Board size 7/);
      await page.locator('[data-testid=summary-inspect]').click();
      await openDrawer(page);
      assert.equal(await page.locator('.side [data-testid=table-options]').first().textContent(), 'Board size 7');
      await page.locator('.side-close').click();
      await page.locator('[data-testid=watch-replay]').click();
      assert.equal(await page.locator('[data-testid=replay-bar] [data-testid=table-options]').textContent(), 'Board size 7');

      // Results are split by what was chosen.
      await page.goto(`${stack.shellUrl}/g/${linkToken}/dashboard`);
      const row = page.locator('[data-testid=option-results][data-option=size] [data-testid=option-result]');
      await row.first().waitFor();
      assert.equal(await row.getAttribute('data-value'), '7');
      assert.equal(await row.getAttribute('data-matches'), '1');
    } finally {
      await b.close();
    }
  });
});
