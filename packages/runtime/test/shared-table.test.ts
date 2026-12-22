import assert from 'node:assert/strict';
import { test } from 'node:test';
import { browser, createTable, push, root, withStack } from '../../../checks/lib.ts';

test('a shared table replaces a private seat with a spectator frame and covers the next handoff', async () => {
  await withStack(async stack => {
    const { linkToken } = await push(stack, `${root}/packages/games/hex`);
    const { joinUrl, tableId } = await createTable(stack, linkToken, 2);
    const browserInstance = await browser();
    try {
      const page = await browserInstance.newPage();
      await page.goto(`${joinUrl}?shared=1`);
      const frame = page.locator('iframe[data-testid=game-frame]');
      const choose = page.getByRole('button', { name: 'Choose private seat' });
      const publicFrame = async () => (await fetch(`${stack.apiUrl}/api/v1/tables/${tableId}/public-frame`)).json();
      assert.equal((await publicFrame()).seat, null);
      assert.deepEqual((await publicFrame()).legalMoves, []);
      await page.locator('[data-testid=waiting-lobby]').waitFor();

      for (const [idx, name] of ['West', 'East'].entries()) {
        await choose.click();
        await page.getByRole('button', { name: 'Add a seat on this device' }).click();
        await page.getByRole('textbox', { name: 'Nickname' }).fill(name);
        await page.getByRole('button', { name: 'Take a seat' }).click();
        await page.getByRole('heading', { name: `Pass to ${name}` }).waitFor();
        assert.equal(await frame.count(), 0);
        await page.getByRole('button', { name: 'Open my seat' }).click();
        await page.locator(idx === 0 ? '[data-testid=waiting-lobby]' : '[data-testid=seat-view][data-seq]').waitFor();
        await page.getByRole('button', { name: 'Seal & show public table' }).click();
        await page.locator(idx === 0 ? '[data-testid=waiting-lobby]' : '[data-testid=seat-view][data-seq]').waitFor();
        assert.equal(await page.getByTestId('confirm-move').count(), 0);
        assert.equal(await page.evaluate(() => Reflect.get(window, '__bgcToken')), null);
      }
      await frame.waitFor();

      await page.reload();
      await choose.click();
      await page.getByRole('button', { name: 'West' }).click();
      await page.getByRole('heading', { name: 'Pass to West' }).waitFor();
      assert.equal(await frame.count(), 0);
    } finally {
      await browserInstance.close();
    }
  });
});
