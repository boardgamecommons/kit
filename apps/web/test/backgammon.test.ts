// Backgammon in a browser: a turn is played by dragging and by tapping on a phone, and by keyboard alone on a wide screen, with one Confirm
// for the whole of it. A match with the cube is doubled and taken. One push serves all of them: Backgammon's is slow.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { join } from 'node:path';
import type { Browser, Page } from 'playwright-core';
import { browser, confirmMove, createTable, push, root, waitSeq, withStack, waitYourTurn } from '../../../checks/lib.ts';

type At = readonly [number, number];
const seqOf = async (page: Page) => Number(await page.locator('[data-testid=seat-view]').getAttribute('data-seq'));
const status = (page: Page) => page.locator('[data-testid=seated]').textContent();

async function sit(b: Browser, joinUrl: string, options: object) {
  const page = await b.newPage(options);
  await page.goto(joinUrl);
  await page.locator('input[name=nickname]').fill('Priya');
  await page.locator('[data-testid=join]').click();
  await waitYourTurn(page);
  const game = page.frameLocator('iframe[data-testid=game-frame]');
  await game.locator('[data-item="point:24"]').waitFor();
  const middle = async (id: string): Promise<At> => {
    const box = (await game.locator(`[data-item="${id}"]`).boundingBox())!;
    return [box.x + box.width / 2, box.y + box.height / 2];
  };
  /** The points a checker can leave, and once one is chosen, where it can go. */
  const open = (what: string) => game.locator(`.mirror [aria-label*="${what}"]`).evaluateAll((all) => all.map((e) => (e as HTMLElement).dataset.item!));
  const goes = async () => [...(await open('land here')), ...(await open('take off'))];
  const confirms = () => page.locator('[data-testid=confirm-move]:enabled').isVisible();
  return { page, game, middle, open, goes, confirms };
}

test('a turn is dragged, tapped or keyed one checker at a time and confirmed once, and the cube is offered and answered', { timeout: 240_000 }, async () => {
  await withStack(async (stack) => {
    const { linkToken } = await push(stack, join(root, 'packages/games/backgammon'));
    const b = await browser();
    try {
      const phone = await sit(b, (await createTable(stack, linkToken, 2, [1])).joinUrl, { viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true });
      const { page, game, middle, open, goes, confirms } = phone;
      const cdp = await page.context().newCDPSession(page);
      const touch = (type: 'touchStart' | 'touchMove' | 'touchEnd', at?: At) => cdp.send('Input.dispatchTouchEvent', { type, touchPoints: at ? [{ x: at[0], y: at[1] }] : [] });
      const drag = async (from: string, to?: string) => {
        const [x, y] = await middle(from);
        await touch('touchStart', [x, y]);
        for (let i = 1; i <= 4; i++) await touch('touchMove', [x + i * 4, y]);
        await game.locator('.mirror[data-holding]').waitFor();
        await game.locator('.landing > span').first().waitFor();
        const [there] = to ? [to] : await goes();
        // A piece this small rides above the finger.
        const [tx, ty] = await middle(there);
        for (let i = 1; i <= 10; i++) await touch('touchMove', [x + ((tx - x) * i) / 10, y + ((ty + 60 - y) * i) / 10]);
        await game.locator('.landing [data-over]').waitFor();
        await page.waitForTimeout(200);
        await touch('touchEnd');
        await page.waitForTimeout(100);
        return there;
      };
      const men = (id: string) => game.locator(`[data-item="${id}"]`).getAttribute('aria-label');

      // Every checker by finger. The last of them is dragged home again and back out before the one Confirm.
      let at = await seqOf(page);
      for (let n = 0; n < 4 && !(await confirms()); n++) await drag((await open('can move'))[0]);
      const played = (await status(page))!;
      const last = (await game.locator('.mirror [aria-pressed=true]').getAttribute('data-item'))!;
      await touch('touchStart', await middle(last));
      const [x, y] = await middle(last);
      for (let i = 1; i <= 4; i++) await touch('touchMove', [x + i * 4, y]);
      const [home] = await (async () => { await game.locator('.mirror [aria-label*="put back"]').waitFor({ state: 'attached' }); return open('put back'); })();
      const [hx, hy] = await middle(home);
      for (let i = 1; i <= 10; i++) await touch('touchMove', [x + ((hx - x) * i) / 10, y + ((hy + 60 - y) * i) / 10]);
      await page.waitForTimeout(200);
      await touch('touchEnd');
      await page.locator('[data-testid=confirm-move]:disabled').waitFor();
      assert.match((await status(page))!, /left to play/);
      await drag(home, last);
      assert.equal(await status(page), played);
      assert.equal(await seqOf(page), at, 'nothing is played before Confirm');
      await confirmMove(page);
      await waitSeq(page, at + 1, at + 2);
      assert.match((await men(last))!, /\d White/);

      // The same by tapping.
      await waitYourTurn(page);
      await game.locator('.mirror [aria-label*="can move"]').first().waitFor();
      at = await seqOf(page);
      for (let n = 0; n < 4 && !(await confirms()); n++) {
        await page.touchscreen.tap(...(await middle((await open('can move'))[0])));
        await game.locator('.mirror [aria-label*=", chosen"]').waitFor();
        await page.touchscreen.tap(...(await middle((await goes())[0])));
        await game.locator('.mirror [aria-label*=", chosen"]').waitFor({ state: 'detached' });
        await page.waitForTimeout(100);
      }
      await confirmMove(page);
      await waitSeq(page, at + 1, at + 9);
      await page.close();

      // By keyboard alone, with the cube.
      const wide = await sit(b, (await createTable(stack, linkToken, 2, [1], { options: { length: 'to3', cube: true } })).joinUrl, { viewport: { width: 1440, height: 900 } });
      const press = async (id: string, key = 'Enter') => {
        await wide.game.locator(`[data-item="${id}"]`).focus();
        await wide.page.keyboard.press(key);
        await wide.page.waitForTimeout(100);
      };
      let doubled = false;
      for (const end = Date.now() + 90_000; !doubled && Date.now() < end; ) {
        await waitYourTurn(wide.page);
        const seq = await seqOf(wide.page);
        const said = (await status(wide.page))!;
        if (/roll, or double/.test(said)) {
          await press('cube');
          await wide.page.locator('[data-testid=confirm-move]:enabled').filter({ hasText: 'Double to 2' }).waitFor();
          await wide.page.keyboard.press('Enter');
          doubled = true;
        } else if (/doubles to/.test(said)) {
          await press('tag:take');
          await wide.page.locator('[data-testid=confirm-move]:enabled').waitFor();
          await wide.page.keyboard.press('Enter');
        } else {
          await wide.game.locator('.mirror [aria-label*="can move"]').first().waitFor();
          for (let n = 0; n < 4 && !(await wide.confirms()); n++) {
            await press((await wide.open('can move'))[0]);
            await press((await wide.goes())[0]);
          }
          // The checker just put down has the keyboard, and Enter there again confirms.
          await wide.page.keyboard.press('Enter');
        }
        await waitSeq(wide.page, seq + 1, seq + 99);
      }
      assert.ok(doubled, 'the cube was offered');
      await waitYourTurn(wide.page);
      // The bot dropped, and the next game waits for this player, or took it and has the cube.
      await wide.game.locator('[data-item="tag:next"]').or(wide.game.locator('#board-facts', { hasText: 'Doubling cube at 2, Red may double' })).first().waitFor({ state: 'attached' });
    } finally {
      await b.close();
    }
  });
});
