// An auction of 38 calls on the real shell, then the kitty and a hand laid face up: read, tapped, dragged and played by keyboard, on a phone held
// either way and on a wide screen, on both renderers.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import type { Frame, Page } from 'playwright-core';
import { browser, confirmMove, createTable, push, root, waitSeq, waitYourTurn, withStack } from '../../../checks/lib.ts';

const shot = (page: Page, name: string) => process.env.SHOTS && page.screenshot({ path: `${process.env.SHOTS}/${name}.png` });
const seqOf = async (page: Page) => Number(await page.locator('[data-testid=seat-view]').getAttribute('data-seq'));
const SIZES = [
  { name: 'phone', viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true, graphics: 'Compatibility', way: 'tap' },
  { name: 'sideways', viewport: { width: 844, height: 390 }, hasTouch: true, isMobile: true, graphics: 'Compatibility', way: 'drag' },
  { name: 'wide', viewport: { width: 1440, height: 900 }, hasTouch: false, isMobile: false, graphics: 'Ultra', way: 'keyboard' },
] as const;

/** Bids that are too small to press, or whose words are too small, cut off or outside their tile. */
const unreadable = (game: Frame) => game.evaluate(() => {
  const problems: string[] = [];
  const words = [...document.querySelectorAll<HTMLElement>('.label')].map((el) => ({ el, at: el.getBoundingClientRect() }));
  for (const b of document.querySelectorAll<HTMLElement>('[data-call]')) {
    const box = b.getBoundingClientRect();
    const mine = words.filter(({ at }) => at.left + at.width / 2 > box.left && at.left + at.width / 2 < box.right && at.top + at.height / 2 > box.top && at.top + at.height / 2 < box.bottom);
    if (!mine.length) problems.push(`${b.dataset.call} has no words`);
    if (Math.min(box.width, box.height) < 43.9) problems.push(`${b.dataset.call} is ${box.width} by ${box.height}`);
    for (const { el, at } of mine) {
      if (parseFloat(getComputedStyle(el).fontSize) < 12) problems.push(`${el.textContent} is too small to read`);
      if (at.left < box.left - 1 || at.right > box.right + 1 || at.top < box.top - 1 || at.bottom > box.bottom + 1) problems.push(`${el.textContent} leaves its tile`);
    }
    if (box.left < 0 || box.top < 0 || box.right > innerWidth || box.bottom > innerHeight) problems.push(`${b.dataset.call} is off the screen`);
  }
  return problems;
});

test('an auction of 38 calls is read and used on every screen, then the kitty and the open hand', { timeout: 240_000 }, async () => {
  await withStack(async (stack) => {
    const { linkToken } = await push(stack, `${root}/packages/presentation/test/auction-game`);
    const b = await browser();
    try {
      await Promise.all(SIZES.map(async ({ name, graphics, way, ...context }) => {
        const ctx = await b.newContext(context);
        const page = await ctx.newPage();
        const errors: string[] = [];
        page.on('pageerror', (e) => errors.push(String(e)));
        page.on('console', (m) => m.type() === 'error' && errors.push(m.text()));
        const { joinUrl } = await createTable(stack, linkToken, 4, [1, 2, 3], { botDelayMs: 0 });
        await page.goto(joinUrl);
        await page.locator('input[name=nickname]').fill('auction');
        await page.locator('[data-testid=join]').click();
        await waitYourTurn(page);
        const game = page.frames().find((f) => f !== page.mainFrame())!;
        await game.locator('.mirror').waitFor();
        if (graphics === 'Ultra') {
          await page.getByRole('button', { name: 'Display' }).click();
          await game.getByRole('radio', { name: 'Ultra' }).click();
          await game.locator('.stage[data-renderer=pixi] .stage-canvas canvas').waitFor();
          await page.keyboard.press('Escape');
        }
        assert.equal(await game.locator('[data-call]').count(), 37);
        await page.waitForTimeout(600);
        await shot(page, `${name}-1-auction`);
        assert.deepEqual(await unreadable(game), [], name);
        const bid = game.locator('[data-call="1-D"]');
        if (way === 'drag') {
          const [from, to] = [(await bid.boundingBox())!, (await game.locator('.mirror-zone').first().boundingBox())!];
          await page.mouse.move(from.x + from.width / 2, from.y + from.height / 2);
          await page.mouse.down();
          await page.mouse.move(to.x + to.width / 2, to.y + to.height / 2, { steps: 12 });
          await page.waitForTimeout(250);
          await page.mouse.up();
        } else if (way === 'keyboard') {
          await bid.focus();
          await page.keyboard.press('Enter');
          await game.locator('[data-call="1-D"][aria-pressed=true]').waitFor();
          await page.locator('[data-testid=confirm-move]:enabled').waitFor();
          await page.keyboard.press('Enter');
        } else {
          await bid.tap();
          await page.locator('[data-testid=confirm-move]:enabled').waitFor();
          await shot(page, `${name}-2-chosen`);
          await confirmMove(page);
        }
        await waitSeq(page, 1, 999);
        // Everyone else passes, so the kitty and partner's hand are this player's. By the first legal thing each time, until a card has been
        // played from each hand.
        const seen = new Set<string>();
        while (!seen.has('open') || !seen.has('play')) {
          await waitYourTurn(page);
          await game.locator('.mirror-target[data-legal=true]').first().waitFor();
          const card = game.locator('.mirror-target[data-legal=true]').last();
          const phase = (await game.locator('[data-call]').count()) ? 'auction' : (await card.getAttribute('data-item'))!.startsWith('open:') ? 'open' : (await page.locator('[data-testid=seated]').textContent())!.includes(': lay') ? 'kitty' : 'play';
          if (!seen.has(phase)) {
            seen.add(phase);
            await page.waitForTimeout(700);
            await shot(page, `${name}-3-${phase}`);
          }
          const at = await seqOf(page);
          await card.click();
          await confirmMove(page);
          await waitSeq(page, at + 1, 999);
        }
        assert.deepEqual([...seen].sort(), ['kitty', 'open', 'play'], name);
        assert.deepEqual(errors, []);
        await ctx.close();
      }));
    } finally {
      await b.close();
    }
  });
});
