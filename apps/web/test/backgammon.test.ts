// Backgammon in a browser: a turn is played by dragging and by tapping on a phone, and by keyboard alone on a wide screen, with one Confirm
// for the whole of it. A match with the cube is doubled and taken. One push serves all of them: Backgammon's is slow.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { join } from 'node:path';
import type { Browser, Page } from 'playwright-core';
import { browser, confirmMove, createTable, push, root, waitSeq, withStack, waitYourTurn } from '../../../checks/lib.ts';

type At = readonly [number, number];
const seqOf = async (page: Page) => Number(await page.locator('[data-testid=seat-view]').getAttribute('data-seq'));
/** The status in full. A phone shows it in two places, and keeps the whole of it here for a screen reader. */
const WHOLE = '[data-testid=seated] .banner-text > .btn-word, [data-testid=seated]:not(:has(.banner-text > .btn-word))';
const status = (page: Page) => page.locator(WHOLE).textContent();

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
  /** Plays one step, and waits until the table has it: the status names what is left, or the whole turn, which can then be confirmed. */
  const step = async (act: () => Promise<unknown>) => {
    const before = await status(page);
    await act();
    // The same words that `status` reads. The whole heading says more than those on a phone, so it was never what it had been.
    await page.waitForFunction(([whole, was]) => ![null, was].includes(document.querySelector(whole!)?.textContent ?? null), [WHOLE, before]);
    if (!/left to play/.test((await status(page))!)) await page.locator('[data-testid=confirm-move]:enabled').waitFor();
  };
  return { page, game, middle, open, goes, confirms, step };
}

test('a turn is dragged, tapped or keyed one checker at a time and confirmed once, and the cube is offered and answered', { timeout: 240_000 }, async () => {
  await withStack(async (stack) => {
    const { linkToken } = await push(stack, join(root, 'packages/games/backgammon'));
    const b = await browser();
    try {
      // The dice are the host's, so this asks for tables until one is this player's to open: an opening roll is never a double, and a checker
      // on 13 can always play both of its dice.
      const seat = async () => sit(b, (await createTable(stack, linkToken, 2, [1])).joinUrl, { viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true });
      let phone = await seat();
      while (await seqOf(phone.page)) {
        await phone.page.close();
        phone = await seat();
      }
      const { page, game, middle, open, goes, confirms, step } = phone;
      const cdp = await page.context().newCDPSession(page);
      const touch = (type: 'touchStart' | 'touchMove' | 'touchEnd', at?: At) => cdp.send('Input.dispatchTouchEvent', { type, touchPoints: at ? [{ x: at[0], y: at[1] }] : [] });
      const drag = async (from: string, to?: string, back = false) => {
        let there = '';
        await step(async () => {
          const [x, y] = await middle(from);
          await touch('touchStart', [x, y]);
          for (let i = 1; i <= 4; i++) await touch('touchMove', [x + i * 4, y]);
          await game.locator('.mirror[data-holding]').waitFor();
          await game.locator('.landing > span').first().waitFor();
          [there] = to ? [to] : back ? await open('put back') : await goes();
          // A piece this small rides above the finger.
          const [tx, ty] = await middle(there);
          for (let i = 1; i <= 10; i++) await touch('touchMove', [x + ((tx - x) * i) / 10, y + ((ty + 60 - y) * i) / 10]);
          await game.locator('.landing [data-over]').waitFor();
          await page.waitForTimeout(200);
          await touch('touchEnd');
        });
        return there;
      };

      // One checker plays both dice by finger. Its last step is dragged back and out again before the one Confirm.
      let at = await seqOf(page);
      const halfway = await drag('point:13');
      await drag(halfway);
      const played = (await status(page))!;
      assert.match(played, /^Your turn: 13\/\d+\.$/);
      const last = (await game.locator('.mirror [aria-pressed=true]').getAttribute('data-item'))!;
      assert.equal(await drag(last, undefined, true), halfway);
      await page.locator('[data-testid=confirm-move]:disabled').waitFor();
      assert.match((await status(page))!, /left to play/);
      await drag(halfway, last);
      assert.equal(await status(page), played);
      assert.equal(await seqOf(page), at, 'nothing is played before Confirm');
      await confirmMove(page);
      await waitSeq(page, at + 1, at + 2);

      // The same by tapping.
      await waitYourTurn(page);
      await game.locator('.mirror [aria-label*="can move"]').first().waitFor();
      at = await seqOf(page);
      for (let n = 0; n < 4 && !(await confirms()); n++) {
        await page.touchscreen.tap(...(await middle((await open('can move'))[0])));
        await game.locator('.mirror [aria-label*=", chosen"]').waitFor();
        await step(async () => page.touchscreen.tap(...(await middle((await goes())[0]))));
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
          doubled = true;
        } else {
          await wide.game.locator('.mirror [aria-label*="can move"]').first().waitFor();
          for (let n = 0; n < 4 && !(await wide.confirms()); n++) {
            await press((await wide.open('can move'))[0]);
            await wide.game.locator('.mirror [aria-label*=", chosen"]').waitFor();
            await wide.step(async () => press((await wide.goes())[0]));
          }
          // The checker just put down has the keyboard, and Enter there again confirms.
          await wide.page.keyboard.press('Enter');
        }
        await waitSeq(wide.page, seq + 1, seq + 99);
      }
      assert.ok(doubled, 'the cube was offered');
      await waitYourTurn(wide.page);
      // Somebody dropped, and the next game waits for this player, or the cube was taken. Whoever has it may have offered it again.
      await wide.game.locator('[data-item="tag:next"]').or(wide.game.locator('#board-facts', { hasText: /Doubling cube at [24],/ })).first().waitFor({ state: 'attached' });
    } finally {
      await b.close();
    }
  });
});
