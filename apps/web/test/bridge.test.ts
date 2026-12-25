// Bridge in a browser: a whole match on a 390 px phone, and calls, cards and dummy's cards by finger, tap and keyboard on a phone held either way and
// on a wide screen, on both renderers and in every theme. One push serves both: it takes a while to admit.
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
      [stack, b, link] = [s, await browser(), (await push(s, join(root, 'packages/games/bridge'))).linkToken];
      ready();
      await new Promise<void>((end) => (done = end));
      await b.close();
    });
    stopped.catch(fail);
  });
}, { timeout: 180_000 });
after(async () => (done?.(), await stopped));

async function sit(options: object, context: object): Promise<{ page: Page; game: FrameLocator; tableId: string; errors: string[] }> {
  const { joinUrl, tableId } = await createTable(stack, link, 4, [1, 2, 3], { botDelayMs: 0, options });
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

/** What the player may do now. Dummy's cards are laid higher on the table than the hand. */
type Kind = 'call' | 'card' | 'dummy' | 'next';
async function kindOf(game: FrameLocator): Promise<Kind> {
  if (await game.locator('[data-call=next]').count()) return 'next';
  if (await game.locator('[data-call=pass]').count()) return 'call';
  const [card, all] = [(await game.locator('[data-card][data-legal=true]').first().boundingBox())!, (await game.locator('.mirror').boundingBox())!];
  return card.y + card.height / 2 < all.y + all.height * 0.6 ? 'dummy' : 'card';
}

/** A bid of seven, which leaves this player to play the hand: in a suit their partner hasn't named, or the partner would play it. */
async function seven(game: FrameLocator): Promise<string> {
  for (const strain of ['N', 'S', 'H', 'D']) if (!(await game.locator(`[data-call$="-${strain}"][aria-label*="bid by Bot 2"]`).count())) return `7-${strain}`;
  return '7-C';
}

/** Words over other words or cut off by the edge, and calls too small to press. */
const unreadable = (game: FrameLocator) => game.locator('.stage').evaluate(() => {
  const out: string[] = [];
  const words = [...document.querySelectorAll<HTMLElement>('.label')].filter((e) => e.textContent).map((e) => ({ text: e.textContent!, at: e.getBoundingClientRect() }));
  for (const [i, { text, at }] of words.entries()) {
    if (at.left < -1 || at.right > innerWidth + 1 || at.top < -1 || at.bottom > innerHeight + 1) out.push(`${text} is cut off`);
    // A line's box is taller than its letters.
    for (const o of words.slice(i + 1)) if (Math.min(at.right, o.at.right) - Math.max(at.left, o.at.left) > 2 && Math.min(at.bottom, o.at.bottom) - Math.max(at.top, o.at.top) > at.height * 0.4) out.push(`${text} and ${o.text} lie over each other`);
  }
  for (const e of document.querySelectorAll<HTMLElement>('[data-call]')) {
    const { width, height } = e.getBoundingClientRect();
    if (Math.min(width, height) < 43.9) out.push(`${e.dataset.call} is ${width} by ${height}`);
  }
  return out;
});

// The match is mostly waiting, so it shares its time with the rest.
describe('a Bridge table', { concurrency: 2 }, () => {
  test('four hands play through on a 390 px phone', { timeout: 240_000 }, async () => {
    const { page, game, tableId, errors } = await sit({ hands: 'four' }, { viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true });
    const legal = game.locator('.mirror-target[data-legal=true]');
    const seen = new Set<Kind>();
    const over = game.locator('.label', { hasText: '★' });
    let hand = 0;
    for (;;) {
      await Promise.race([waitYourTurn(page), over.waitFor()]);
      if (await over.count()) break;
      await legal.first().waitFor();
      const kind = await kindOf(game);
      // The won bid slides to its place first.
      if (!seen.has(kind)) await page.waitForTimeout(700);
      if (process.env.SHOTS && !seen.has(kind)) await page.screenshot({ path: `${process.env.SHOTS}/match-${kind}.png` });
      if (!seen.has(kind)) assert.deepEqual(await unreadable(game), [], kind);
      seen.add(kind);
      const at = await seqOf(page);
      // The first hand has a dummy to play.
      const bid = kind === 'call' && hand === 0 ? await seven(game) : 'pass';
      const call = game.locator(`[data-call="${bid}"][data-legal=true]`);
      await (kind !== 'call' ? legal.last() : (await call.count()) ? call : game.locator('[data-call=pass]')).tap();
      if (kind === 'next') hand++;
      await confirmMove(page);
      // The last card of the match is the last move, whoever plays it.
      await Promise.race([waitSeq(page, at + 1, 9999), over.waitFor()]);
    }
    assert.deepEqual([...seen].sort(), ['call', 'card', 'dummy', 'next']);
    const { log } = (await api(stack, 'GET', `/api/v1/tables/${tableId}/log`)).body;
    assert.equal(log.at(-1).events.at(-1).type, 'bridge.game-over');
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
    test(`calls, cards and dummy's cards go by dragging, tapping and keyboard at every size and in every theme on ${graphics}`, { timeout: 360_000 }, async () => {
      await Promise.all(SIZES.map(async ({ name, ...context }) => {
        const did: Record<string, Set<string>> = { call: new Set(), card: new Set(), dummy: new Set() };
        const themes = new Set<string>();
        // A table for each way to call, and three tricks at each.
        for (const [round, calling] of WAYS.entries()) {
          const { page, game, errors } = await sit({}, context);
          const legal = game.locator('.mirror-target[data-legal=true]');
          await waitYourTurn(page);
          await legal.first().waitFor();
          const display = page.getByRole('button', { name: 'Display' });
          if (!(await display.isVisible())) await page.locator('.settings summary').click();
          await display.click();
          await game.getByRole('radio', { name: graphics, exact: true }).click();
          await page.keyboard.press('Escape');
          await game.locator(`.stage[data-renderer=${graphics === 'Ultra' ? 'pixi' : 'compat'}]`).waitFor();
          const used = { card: round, dummy: round + 1 };
          for (let n = 0; n < 5; n++) {
            const theme = THEMES[(n + round) % THEMES.length];
            await page.emulateMedia(theme);
            themes.add(`${theme.colorScheme} ${theme.contrast}`);
            await waitYourTurn(page);
            await legal.first().waitFor();
            const kind = await kindOf(game) as 'call' | 'card' | 'dummy';
            const way = kind === 'call' ? calling : WAYS[used[kind]++ % WAYS.length];
            const where = `${name}, ${kind} by ${way}, ${theme.colorScheme} ${theme.contrast}`;
            // Pieces settle before they are measured.
            await page.waitForTimeout(500);
            assert.deepEqual(await unreadable(game), [], where);
            if (process.env.SHOTS) await page.screenshot({ path: `${process.env.SHOTS}/${graphics}-${name}-${round}${n}-${kind}-${way}.png` });
            const at = await seqOf(page);
            // Somebody may double it, and then there is only a pass to give.
            const top = game.locator(`[data-call="${kind === 'call' ? await seven(game) : ''}"][data-legal=true]`);
            const piece = kind !== 'call' ? legal.first() : (await top.count()) ? top : game.locator('[data-call=pass]');
            const { width, height } = (await piece.boundingBox())!;
            if (way === 'drag') {
              // The card the keyboard left its ring on lies over its neighbours, and would be the one picked up.
              await game.locator('body').evaluate(() => (document.activeElement as HTMLElement | null)?.blur());
              const from = (await piece.boundingBox())!;
              const onto = (await game.locator('.mirror-zone').first().boundingBox())!;
              await page.mouse.move(from.x + from.width * 0.2, from.y + from.height * 0.2);
              await page.mouse.down();
              await page.mouse.move(onto.x + onto.width / 2, onto.y + onto.height / 2, { steps: 12 });
              // A busy machine draws the place it will land a while after the hand is over it, and a piece let go before that goes back.
              // A call has no outline, since your own plate is wider than the tile. Its words must be over the plate and at rest.
              if (kind === 'call') {
                const words = game.locator('.label', { hasText: /^(7(NT|[♣♦♥♠])|Pass)$/ });
                const over = () => words.evaluateAll((all) => {
                  const at = document.querySelector('.mirror-zone')!.getBoundingClientRect();
                  return all.map((e) => e.getBoundingClientRect()).find((r) => Math.abs(r.x + r.width / 2 - at.x - at.width / 2) < at.width / 2 && Math.abs(r.y + r.height / 2 - at.y - at.height / 2) < at.height)?.y;
                });
                for (let was: number | undefined, i = 0; ; i++) {
                  const now = await over();
                  if (now !== undefined && now === was) break;
                  assert.ok(i < 100, `${where}: the tile goes with the hand`);
                  was = now;
                  await page.waitForTimeout(150);
                }
              } else await game.locator('.landing [data-over]').waitFor().catch((e) => assert.fail(`${where}: ${e.message}`));
              if (process.env.SHOTS) await page.screenshot({ path: `${process.env.SHOTS}/${graphics}-${name}-${round}${n}-held.png` });
              await page.mouse.up();
            } else if (way === 'tap') {
              await piece.click({ position: { x: width * 0.2, y: height * 0.2 } });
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
          assert.deepEqual(errors, [], name);
          await page.context().close();
        }
        assert.deepEqual([did.call.size, did.card.size, did.dummy.size, themes.size], [3, 3, 3, 4], name);
      }));
    });
});
