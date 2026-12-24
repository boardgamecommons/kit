// From an invite link to a first move: the guest sees what they were invited to beside the table, and the game that loaded
// while they read is the one they play.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import type { Page } from 'playwright-core';
import { api, browser, confirmMove, createTable, join, push, root, Seat, waitYourTurn, withStack } from '../../../checks/lib.ts';

const SIZES = [
  { width: 390, height: 844, isMobile: true, hasTouch: true },
  { width: 1280, height: 800 },
  { width: 844, height: 390, isMobile: true, hasTouch: true },
];

/** What the panel asks for is on screen without scrolling, alone or beside the picture a host gives the game. */
async function docked(page: Page, wanted: string, where: string) {
  await fitsOnScreen(page, wanted, where);
  const picture = await page.evaluateHandle(() => document.querySelector('.stagebox')!.appendChild(Object.assign(document.createElement('div'), { className: 'stage-picture' })));
  const { table, dock } = await fitsOnScreen(page, wanted, `${where} with a picture`);
  await picture.evaluate((el) => el.remove());
  assert.ok(table.height > 100 && table.width > 100, `${where}: the table is ${table.width}x${table.height}`);
  assert.ok(dock.top >= table.bottom - 1 || dock.left >= table.right - 1, `${where}: the panel covers the table`);
}

async function fitsOnScreen(page: Page, wanted: string, where: string) {
  const boxes = await page.evaluate((id) => {
    const box = (el: Element | null) => el?.getBoundingClientRect().toJSON() as DOMRect;
    return { table: box(document.querySelector('[data-testid=game-holder]')), dock: box(document.querySelector('.dock')), wanted: box(document.querySelector(`[data-testid=${id}]`)), height: innerHeight, scroll: document.documentElement.scrollHeight - innerHeight };
  }, wanted);
  assert.ok(boxes.wanted.bottom <= boxes.height && boxes.wanted.top >= 0, `${where}: ${wanted} is off screen at ${Math.round(boxes.wanted.bottom)} of ${boxes.height}`);
  assert.ok(boxes.scroll <= 1, `${where}: the page scrolls ${boxes.scroll} px`);
  return boxes;
}

test('an invited guest sees the game, the host and the open seats, reads for a while, sits down and moves', async () => {
  await withStack(async (stack) => {
    const { linkToken } = await push(stack, `${root}/packages/games/hex`);
    const b = await browser();
    try {
      for (const { width, height, ...touch } of SIZES) {
        const where = `${width}x${height}`;
        const { tableId, joinUrl } = await createTable(stack, linkToken, 2);
        const { token } = await join(stack, tableId, 'Priya');
        const ctx = await b.newContext({ viewport: { width, height }, ...touch });
        const page = await ctx.newPage();
        await page.goto(joinUrl);
        await page.getByRole('heading', { level: 1, name: 'Hex with Priya' }).waitFor();
        await page.waitForFunction(() => document.title === 'Hex with Priya · Board Game Commons', null, { timeout: 5000 });
        assert.equal(await page.getByTestId('open-seats').innerText(), '1 of 2 seats open');
        assert.equal(await page.getByTestId('invite').count(), 0, 'a guest is not asked to invite players');

        // The game loads while the guest reads, in the frame they will play in.
        const frame = page.getByTestId('game-frame');
        await page.frameLocator('[data-testid=game-frame]').locator('body').waitFor({ state: 'attached' });
        await docked(page, 'join', where);
        await frame.evaluate((el) => Object.assign(el, { here: true }));

        await page.getByRole('textbox', { name: 'Your name' }).fill('Sam');
        const host = new Seat(stack, tableId, token);
        const dealt = host.connect();
        await page.getByTestId('join').click();
        const deal = await dealt;
        host.send({ t: 'move', move: deal.legalMoves[0], clientMoveId: 'first' });
        await waitYourTurn(page);
        assert.equal(await frame.evaluate((el) => 'here' in el), true, `${where}: sitting down loaded the game again`);
        assert.equal(await page.evaluate(() => document.activeElement?.getAttribute('data-testid')), 'seated', 'focus follows the guest to the table');
        await page.frameLocator('[data-testid=game-frame]').locator('[data-move-index]').first().click();
        await confirmMove(page);
        await host.frameAtLeast(2);
        const { body } = await api<{ log: { seat: string }[] }>(stack, 'GET', `/api/v1/tables/${tableId}/log`);
        assert.deepEqual(body.log.map((e) => e.seat), ['s0', 's1'], `${where}: the host logged the guest's move`);
        host.close();
        await ctx.close();
      }
    } finally {
      await b.close();
    }
  });
});

test('a host waiting for players can send the link without scrolling', async () => {
  await withStack(async (stack) => {
    const { linkToken } = await push(stack, `${root}/packages/games/hearts`);
    const b = await browser();
    try {
      for (const { width, height, ...touch } of SIZES) {
        const { joinUrl } = await createTable(stack, linkToken, 4);
        const ctx = await b.newContext({ viewport: { width, height }, ...touch });
        await ctx.addInitScript(() => {
          Object.defineProperty(navigator, 'share', { value: async (data: ShareData) => void Reflect.set(window, '__shared', data) });
        });
        const page = await ctx.newPage();
        await page.goto(joinUrl);
        await page.getByRole('textbox', { name: 'Your name' }).fill('Priya');
        await page.getByTestId('join').click();
        await page.getByTestId('waiting-lobby').waitFor();
        await docked(page, 'invite-copy', `${width}x${height}`);
        assert.equal(await page.locator('#table-drawer[data-open="true"]').count(), 0, 'the table menu stays shut');

        // A phone hands the link to its own share sheet; a computer copies it.
        const share = page.getByTestId('invite-share');
        assert.equal(await share.count(), touch.hasTouch ? 1 : 0);
        if (touch.hasTouch) {
          await share.click();
          assert.deepEqual(await page.evaluate(() => Reflect.get(window, '__shared')), { title: 'Play Hearts', url: joinUrl });
        }
        await ctx.close();
      }
    } finally {
      await b.close();
    }
  });
});

test('nobody sees the frame before the game has drawn its board', async () => {
  await withStack(async (stack) => {
    const { linkToken } = await push(stack, `${root}/packages/games/hex`);
    const b = await browser();
    try {
      const { joinUrl } = await createTable(stack, linkToken, 2, [1]);
      const page = await b.newPage();
      // A slow socket: the game's code is ready long before there is a board to draw.
      let deliver = () => {};
      const held = new Promise<void>((r) => (deliver = r));
      await page.routeWebSocket(/\/ws/, (ws) => {
        const server = ws.connectToServer();
        server.onMessage((m) => void held.then(() => ws.send(m)));
      });
      await page.goto(joinUrl);
      await page.getByRole('textbox', { name: 'Your name' }).fill('Sam');
      await page.getByTestId('join').click();
      await page.getByTestId('seated').waitFor();
      const frame = page.getByTestId('game-holder');
      await page.frameLocator('[data-testid=game-frame]').getByText('Setting the table').waitFor({ state: 'attached' });
      await page.waitForTimeout(1000);
      assert.equal(await frame.evaluate((el) => getComputedStyle(el).opacity), '0', 'the blank frame stays out of sight');
      assert.match(await page.locator('[data-testid=seated] .banner-text').innerText(), /Connecting/);
      deliver();
      await waitYourTurn(page);
      assert.equal(await frame.evaluate((el) => getComputedStyle(el).opacity), '1', 'the drawn board shows');
    } finally {
      await b.close();
    }
  });
});
