// A signed-in player at the table (ADR 0009): their seat opens on any device, the first of two moves counts without an error, and
// they may still sit down as a guest. The test stands in for the platform that knows who they are.
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { join as pathJoin } from 'node:path';
import { test } from 'node:test';
import type { Browser, Page } from 'playwright-core';
import { api, browser, createTable, drawn, join, openDrawer, push, root, waitSeq, waitYourTurn, withStack, type Stack } from '../../../checks/lib.ts';
import { openCatalog } from '../../../packages/runtime/src/catalog-node.ts';
import { playerCalls } from '../../../packages/runtime/src/players.ts';

type Saved = { tableId: string; token: string; guest: boolean; linked: boolean };

/** Browsers signed in as Sam. Each keeps its own seats and says which it saved. */
function accountOn(stack: Stack, b: Browser) {
  const catalog = openCatalog(pathJoin(stack.dataDir, 'catalog.sqlite'));
  const calls = playerCalls({ catalog, room: async () => ({ status: 200, body: { bots: [] } }) });
  const sam = randomUUID();
  const signIn = async (options: object = {}) => {
    const device = randomUUID();
    const saved: Saved[] = [];
    const down = { now: false };
    const context = await b.newContext(options);
    await context.exposeFunction('__openSeat', async (tableId: string) => {
      if (down.now) throw new Error('no answer');
      return calls.openSeat(sam, device, tableId);
    });
    await context.exposeFunction('__saved', async (seat: Saved) => {
      saved.push(seat);
      if (!seat.guest && !seat.linked) await calls.claimSeats(sam, device, [seat]);
    });
    await context.addInitScript(() => {
      const w = window as any;
      w.__bgcAccount = { name: 'Sam', openSeat: (id: string) => w.__openSeat(id) };
      addEventListener('bgc:seat-saved', (e) => w.__saved((e as CustomEvent).detail));
    });
    return { page: await context.newPage(), saved, down };
  };
  return { signIn };
}

const choose = async (page: Page, cell: number) => {
  await page.frameLocator('[data-testid=game-frame]').locator('[data-move-index]').nth(cell).click();
  await page.locator('[data-testid=confirm-move]:enabled').waitFor();
};

test('a seat taken on one device opens on another, and the first of two moves at once counts', async () => {
  await withStack(async (stack) => {
    const { linkToken } = await push(stack, `${root}/packages/games/hex`);
    const { tableId, joinUrl } = await createTable(stack, linkToken, 2);
    const b = await browser();
    try {
      const { signIn } = accountOn(stack, b);
      const laptop = await signIn();
      await laptop.page.goto(joinUrl);
      await laptop.page.getByTestId('join').waitFor();
      assert.equal(await laptop.page.getByTestId('playing-as').innerText(), 'Playing as Sam');
      assert.equal(await laptop.page.getByRole('textbox', { name: 'Your name' }).count(), 0);
      await laptop.page.getByTestId('join').click();
      await join(stack, tableId, 'Kit');
      await waitYourTurn(laptop.page);
      assert.deepEqual(laptop.saved.map(({ guest, linked }) => ({ guest, linked })), [{ guest: false, linked: false }]);
      assert.equal(await laptop.page.evaluate(() => localStorage.getItem('bgc:nickname')), null, 'the account’s name is not left for the next guest');

      const phone = await signIn({ viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true });
      await phone.page.addInitScript(() => new MutationObserver(() => {
        if (document.querySelector('[data-testid=join]')) (window as any).__asked = true;
      }).observe(document, { childList: true, subtree: true }));
      await phone.page.goto(joinUrl);
      await waitYourTurn(phone.page);
      assert.equal(await phone.page.evaluate(() => (window as any).__asked), undefined, 'nobody is asked to sit down twice');
      assert.equal(phone.saved[0].linked, true);
      assert.equal((await api(stack, 'GET', `/api/v1/tables/${tableId}`)).body.seats[0].nickname, 'Sam');

      await choose(laptop.page, 0);
      await choose(phone.page, 5);
      // Both at once: whichever reaches the room second is let go without a word.
      await Promise.all([laptop, phone].map(({ page }) => page.locator('[data-testid=confirm-move]').dispatchEvent('click')));
      for (const { page } of [laptop, phone]) {
        await waitSeq(page, 1);
        await page.locator('[data-testid=seat-view][data-your-turn=false]').waitFor();
        assert.equal(await page.getByTestId('message').count(), 0, 'no error is shown');
      }
      const { body } = await api<{ log: { seat: string }[] }>(stack, 'GET', `/api/v1/tables/${tableId}/log`);
      assert.deepEqual(body.log.map((e) => e.seat), ['s0']);

      await openDrawer(laptop.page);
      await laptop.page.reload();
      await waitSeq(laptop.page, 1);
      await openDrawer(laptop.page);
      await laptop.page.locator('[data-testid=seat]').first().waitFor();
      assert.equal(await laptop.page.getByTestId('copy-seat-link').count(), 0, 'a linked seat has no recovery link to copy');
    } finally {
      await b.close();
    }
  });
});

test('a signed-in player may sit down as a guest, and is not given a second seat while the account can’t answer', async () => {
  await withStack(async (stack) => {
    const { linkToken } = await push(stack, `${root}/packages/games/hex`);
    const { tableId, joinUrl } = await createTable(stack, linkToken, 2);
    const b = await browser();
    try {
      const { page, saved, down } = await accountOn(stack, b).signIn();
      down.now = true;
      await page.goto(joinUrl);
      await page.getByRole('button', { name: 'Try again' }).waitFor();
      assert.equal(await page.getByTestId('join').count(), 0);
      down.now = false;
      await page.getByRole('button', { name: 'Try again' }).click();
      await page.getByTestId('playing-as').waitFor();

      await page.getByRole('button', { name: 'Play as guest' }).click();
      const name = page.getByRole('textbox', { name: 'Your name' });
      assert.equal(await name.inputValue(), '');
      await page.getByRole('button', { name: 'Play as Sam' }).waitFor();
      await name.fill('Someone else');
      await page.getByTestId('join').click();
      await page.getByTestId('seated').waitFor();
      assert.deepEqual(saved.map((s) => s.guest), [true]);
      assert.equal(await page.evaluate((id) => JSON.parse(localStorage.getItem('bgc:seats')!)[id].guest, tableId), true, 'so its rematch stays out of the account too');

      // The same browser, once its session has been ended from another.
      await page.routeWebSocket(/\/ws/, (ws) => ws.close({ code: 4403, reason: 'signed-out' }));
      await page.reload();
      await page.getByText('Your seat was closed in this browser.').waitFor();
      await drawn(page);
    } finally {
      await b.close();
    }
  });
});

test('a guest’s choice holds while the account can’t be reached, and a recovered seat stays out of the account', async () => {
  await withStack(async (stack) => {
    const { linkToken } = await push(stack, `${root}/packages/games/hex`);
    const { tableId, joinUrl } = await createTable(stack, linkToken, 2);
    const b = await browser();
    try {
      const { signIn } = accountOn(stack, b);
      const { page, saved, down } = await signIn();
      down.now = true;
      await page.goto(joinUrl);
      await page.getByRole('button', { name: 'Play as guest' }).click();
      await page.getByRole('textbox', { name: 'Your name' }).fill('Someone else');
      await page.getByTestId('join').click();
      await page.getByTestId('seated').waitFor();
      assert.deepEqual(saved.map((s) => s.guest), [true]);

      const recover = async () => (await api<{ code: string; reclaimToken: string }>(stack, 'POST', `/api/v1/tables/${tableId}/reclaim-token`, { token: kit })).body;
      const kit = (await join(stack, tableId, 'Kit')).token;
      const byLink = await signIn();
      const { reclaimToken } = await recover();
      await byLink.page.goto(`${joinUrl}?seat=${reclaimToken}`);
      await byLink.page.getByTestId('seated').waitFor();
      assert.deepEqual(byLink.saved.map((s) => s.guest), [true]);
    } finally {
      await b.close();
    }
  });
});
