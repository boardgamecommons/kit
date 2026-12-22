// A seat token that no longer holds a seat: the table and the queue say so, instead of reconnecting for ever.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { api, browser, createTable, join, push, root, withStack } from '../../../checks/lib.ts';

test('a seat a bot took while its player was away is shown as gone, on the table and in the queue', async () => {
  await withStack(async (stack) => {
    const { linkToken } = await push(stack, `${root}/packages/games/hex`);
    const { tableId, joinUrl } = await createTable(stack, linkToken, 2);
    const away = await join(stack, tableId, 'Away');
    await join(stack, tableId, 'Here');
    assert.equal((await api(stack, 'POST', `/api/v1/tables/${tableId}/leave`, { token: away.token })).status, 200);
    const b = await browser();
    try {
      const page = await (await b.newContext()).newPage();
      let sockets = 0;
      page.on('websocket', () => sockets++);
      await page.addInitScript(([id, token]) => {
        localStorage.setItem('bgc:seats', JSON.stringify({ [id]: { token, nickname: 'Away', game: 'hex' } }));
      }, [tableId, away.token]);
      await page.goto(joinUrl);
      await page.getByText('This seat is no longer yours.').first().waitFor();
      const tried = sockets;
      await page.waitForTimeout(1000);
      assert.equal(sockets, tried, 'the page stops reconnecting');

      await page.goto(`${stack.shellUrl}/queue`);
      const row = page.locator('li.queue-row', { has: page.locator(`[data-table-id="${tableId}"]`) });
      await row.getByText('This seat is no longer yours.').waitFor();
      assert.equal(await row.getAttribute('data-state'), 'revoked');
    } finally {
      await b.close();
    }
  });
});
