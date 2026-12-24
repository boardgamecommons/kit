// Oh Hell for seven in a browser: a whole match on a 390 px phone, and every kind of move by finger, tap and keyboard on a phone held either way
// and on a wide screen, on both renderers and in every theme. One push serves both: it takes a while to admit.
import { after, before, describe, test } from 'node:test';
import assert from 'node:assert/strict';
import { join } from 'node:path';
import type { Browser, FrameLocator, Page } from 'playwright-core';
import { api, browser, confirmMove, createTable, push, root, waitSeq, waitYourTurn, withStack, type Stack } from '../../../checks/lib.ts';

let [stack, b, link, done]: [Stack, Browser, string, () => void] = [] as never;
let stopped: Promise<void>;
before(async () => {
  await new Promise<void>((ready, fail) => {
    stopped = withStack(async (s) => {
      [stack, b, link] = [s, await browser(), (await push(s, join(root, 'packages/games/oh-hell'))).linkToken];
      ready();
      await new Promise<void>((end) => (done = end));
      await b.close();
    });
    stopped.catch(fail);
  });
}, { timeout: 180_000 });
after(async () => (done?.(), await stopped));

async function sit(options: object, context: object): Promise<{ page: Page; game: FrameLocator; tableId: string; errors: string[] }> {
  const { joinUrl, tableId } = await createTable(stack, link, 7, [1, 2, 3, 4, 5, 6], { botDelayMs: 0, options });
  const page = await (await b.newContext(context)).newPage();
  // Pieces move at double speed, so a match takes a minute.
  await page.addInitScript(() => window === top && localStorage.setItem('bgc:settings', JSON.stringify({ motion: '2x' })));
  const errors: string[] = [];
  page.on('pageerror', (e) => errors.push(String(e)));
  page.on('console', (m) => m.type() === 'error' && errors.push(m.text()));
  await page.goto(joinUrl);
  await page.locator('input[name=nickname]').fill('Priya');
  await page.locator('[data-testid=join]').click();
  return { page, game: page.frameLocator('iframe[data-testid=game-frame]'), tableId, errors };
}
const seqOf = async (page: Page) => Number(await page.locator('[data-testid=seat-view]').getAttribute('data-seq'));

/** Words over other words or cut off by the edge, and bids too small to press. */
const unreadable = (game: FrameLocator) => game.locator('.stage').evaluate(() => {
  const out: string[] = [];
  const words = [...document.querySelectorAll<HTMLElement>('.label')].filter((e) => e.textContent).map((e) => ({ text: e.textContent!, at: e.getBoundingClientRect() }));
  for (const [i, { text, at }] of words.entries()) {
    if (at.left < -1 || at.right > innerWidth + 1 || at.top < -1 || at.bottom > innerHeight + 1) out.push(`${text} is cut off`);
    // A line's box is taller than its letters.
    for (const o of words.slice(i + 1)) if (Math.min(at.right, o.at.right) - Math.max(at.left, o.at.left) > 2 && Math.min(at.bottom, o.at.bottom) - Math.max(at.top, o.at.top) > at.height * 0.4) out.push(`${text} and ${o.text} lie over each other`);
  }
  for (const e of document.querySelectorAll<HTMLElement>('[data-bid]')) {
    const { width, height } = e.getBoundingClientRect();
    if (Math.min(width, height) < 43.9) out.push(`bid ${e.dataset.bid} is ${width} by ${height}`);
  }
  return out;
});

// The match is mostly waiting, so it shares its time with the rest.
describe('a table of seven', { concurrency: 2 }, () => {
  test('a match for seven plays through on a 390 px phone', { timeout: 240_000 }, async () => {
    const { page, game, tableId, errors } = await sit({ order: 'down', most: 'five' }, { viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true });
    const legal = game.locator('.mirror-target[data-legal=true]');
    const seen = new Set<string>();
    // Five bids and fifteen cards.
    for (let n = 1; n <= 20; n++) {
      await waitYourTurn(page);
      // The hand before is shown for a moment first.
      await legal.first().waitFor();
      const kind = (await game.locator('[data-bid]').count()) ? 'bid' : 'card';
      if (!seen.has(kind)) assert.deepEqual(await unreadable(game), [], kind);
      seen.add(kind);
      const at = await seqOf(page);
      await legal.last().tap();
      await confirmMove(page);
      if (n < 20) await waitSeq(page, at + 1, 999);
    }
    await game.locator('#board-facts', { hasText: 'Final scores: ' }).waitFor({ state: 'attached' });
    const { log } = (await api(stack, 'GET', `/api/v1/tables/${tableId}/log`)).body;
    assert.equal(log.length, 7 * 20);
    assert.equal(log.at(-1).events.at(-1).type, 'oh-hell.game-over');
    assert.deepEqual(errors, []);
  });

  const SIZES = [
    { name: 'phone', viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true },
    { name: 'sideways', viewport: { width: 844, height: 390 }, hasTouch: true, isMobile: true },
    { name: 'wide', viewport: { width: 1440, height: 900 } },
  ];
  const THEMES = [{ colorScheme: 'dark', contrast: 'no-preference' }, { colorScheme: 'light', contrast: 'no-preference' }, { colorScheme: 'dark', contrast: 'more' }, { colorScheme: 'light', contrast: 'more' }] as const;
  const WAYS = ['drag', 'tap', 'keyboard'] as const;

  for (const graphics of ['Compatibility', 'Ultra'])
    test(`seven bid and play by dragging, tapping and keyboard at every size and in every theme on ${graphics}`, { timeout: 240_000 }, async () => {
      await Promise.all(SIZES.map(async ({ name, ...context }) => {
        const { page, game, errors } = await sit({ order: 'up', most: 'five' }, context);
        const legal = game.locator('.mirror-target[data-legal=true]');
        await waitYourTurn(page);
        await legal.first().waitFor();
        const display = page.getByRole('button', { name: 'Display' });
        if (!(await display.isVisible())) await page.locator('[aria-controls=game-tools-menu]').click();
        await display.click();
        await game.getByRole('radio', { name: graphics, exact: true }).click();
        await page.keyboard.press('Escape');
        await game.locator(`.stage[data-renderer=${graphics === 'Ultra' ? 'pixi' : 'compat'}]`).waitFor();
        const did: Record<string, Set<string>> = { bid: new Set(), card: new Set() };
        const used = { bid: 0, card: 0 };
        // Three hands and a bid: four bids, six cards.
        for (let n = 0; n < 10; n++) {
          const theme = THEMES[n % THEMES.length];
          await page.emulateMedia(theme);
          await waitYourTurn(page);
          await legal.first().waitFor();
          const kind = (await game.locator('[data-bid]').count()) ? 'bid' : 'card';
          const way = WAYS[used[kind]++ % WAYS.length];
          const where = `${name}, ${kind} by ${way}, ${theme.colorScheme} ${theme.contrast}`;
          // Pieces settle before they are measured.
          await page.waitForTimeout(500);
          assert.deepEqual(await unreadable(game), [], where);
          if (process.env.SHOTS) await page.screenshot({ path: `${process.env.SHOTS}/${graphics}-${name}-${n}-${kind}-${way}.png` });
          const at = await seqOf(page);
          const piece = legal.first();
          if (way === 'drag') {
            // The card the keyboard left its ring on lies over its neighbours, and would be the one picked up.
            await game.locator('body').evaluate(() => (document.activeElement as HTMLElement | null)?.blur());
            const from = (await piece.boundingBox())!;
            const onto = kind === 'bid' ? (await game.locator('.mirror-zone').first().boundingBox())! : (await game.locator('.mirror').boundingBox())!;
            const to = { x: onto.x + onto.width / 2, y: onto.y + onto.height * (kind === 'bid' ? 0.5 : 0.35) };
            const number = game.locator('.label', { hasText: new RegExp(`^${await piece.getAttribute('data-bid')}$`) });
            const lay = kind === 'bid' ? await number.evaluateAll((all) => all.map((e) => e.getBoundingClientRect().y)) : [];
            await page.mouse.move(from.x + from.width * 0.3, from.y + from.height * 0.3);
            await page.mouse.down();
            await page.mouse.move(to.x, to.y, { steps: 12 });
            // A busy machine draws the place it will land a while after the hand is over it, and a piece let go before that goes back.
            await game.locator('.landing [data-over]').waitFor().catch((e) => assert.fail(`${where}: ${e.message}`));
            const now = await number.evaluateAll((all) => all.map((e) => e.getBoundingClientRect().y));
            if (kind === 'bid') assert.ok(now.some((y, i) => Math.abs(y - lay[i]) > 40), `${where}: the number goes with its tile`);
            if (process.env.SHOTS) await page.screenshot({ path: `${process.env.SHOTS}/${graphics}-${name}-${n}-held.png` });
            await page.mouse.up();
          } else if (way === 'tap') {
            await piece.click();
            await confirmMove(page);
          } else {
            await piece.focus();
            await page.keyboard.press('Enter');
            await game.locator('.mirror-target[aria-pressed=true]').waitFor();
            await page.locator('[data-testid=confirm-move]:enabled').waitFor();
            await page.keyboard.press('Enter');
          }
          await waitSeq(page, at + 1, 999).catch((e) => assert.fail(`${where}: ${e.message}`));
          did[kind].add(way);
        }
        assert.deepEqual([did.bid.size, did.card.size], [3, 3], name);
        assert.deepEqual(errors, [], name);
      }));
    });
});
