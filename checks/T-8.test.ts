// T-8: animation speed 1x/2x/instant; text scaling to 200%. Acceptance: settings persist per player.
// Proxy: Phase 1 has no accounts, so a player is a browser profile. A Playwright browser context (its own
// localStorage) stands in for one player's browser, and a second context for another player.
// Settings are applied in the shell and, over the shell-to-frame port, inside every game frame.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { browser, createTable, push, root, withStack } from './lib.ts';

const TABLES = [
  { game: 'hearts', seats: 4, bots: [1, 2, 3] },
  { game: 'hex', seats: 2, bots: [1] },
  { game: 'terraces', seats: 2, bots: [1] },
  { game: 'reversi', seats: 2, bots: [1] },
  { game: 'chess', seats: 2, bots: [1] },
  { game: 'shogi', seats: 2, bots: [1] },
  { game: 'xiangqi', seats: 2, bots: [1] },
  { game: 'draughts', seats: 2, bots: [1] },
  { game: 'backgammon', seats: 2, bots: [1] },
  { game: 'crokinole', seats: 2, bots: [1] },
];
const PHONE = { viewport: { width: 375, height: 812 }, isMobile: true, hasTouch: true };

/** Root font size in px and --bgc-motion in ms, as the document computes them. */
const applied = (f: any): Promise<{ font: number; motion: number }> =>
  f.evaluate(() => {
    const s = getComputedStyle(document.documentElement);
    const m = s.getPropertyValue('--bgc-motion').trim();
    return { font: parseFloat(s.fontSize), motion: m.endsWith('ms') ? parseFloat(m) : parseFloat(m) * 1000 };
  });

/** Sideways scroll, an element past the viewport's edges (the A-1 bar), or content wider than its own box,
 * outside a [data-scroll-x] region. */
const overflow = (f: any): Promise<string[]> =>
  f.evaluate(() => {
    const w = document.documentElement.clientWidth;
    const problems: string[] = [];
    if (document.documentElement.scrollWidth > w + 1) problems.push(`page scrolls sideways (${document.documentElement.scrollWidth} > ${w})`);
    if (window.top !== window && document.documentElement.scrollHeight > innerHeight + 1) problems.push(`frame scrolls inside its height (${document.documentElement.scrollHeight} > ${innerHeight})`);
    for (const el of document.querySelectorAll<HTMLElement>('body *')) {
      const r = el.getBoundingClientRect();
      if (!r.width || !r.height || getComputedStyle(el).visibility === 'hidden' || el.closest('[data-scroll-x]')) continue;
      if (r.right > w + 1 || r.left < -1) problems.push(`clipped: ${el.tagName}.${el.className} ${Math.round(r.left)}..${Math.round(r.right)} of ${w}`);
      if (el.scrollWidth > el.clientWidth + 1 && el.clientWidth) problems.push(`overflows its box: ${el.tagName}.${el.className} ${el.scrollWidth} > ${el.clientWidth}`);
    }
    return problems.slice(0, 10);
  });

/** Font size of every visible element that holds its own text, outside SVG (SVG text scales with its drawing). */
const textSizes = (f: any): Promise<{ what: string; px: number }[]> =>
  f.evaluate(() =>
    [...document.querySelectorAll<HTMLElement>('body *')]
      .filter((el) => !el.closest('svg') && el.getBoundingClientRect().width > 1 && el.getBoundingClientRect().height > 1 && [...el.childNodes].some((n) => n.nodeType === 3 && n.textContent!.trim()))
      .map((el) => ({ what: `${el.tagName}.${el.className} "${el.textContent!.trim().slice(0, 15)}"`, px: parseFloat(getComputedStyle(el).fontSize) })),
  );

async function choose(page: any, label: 'Text size' | 'Animation' | 'Vibration', value: string) {
  await page.locator('.settings summary').click();
  await page.getByLabel(label).selectOption(value);
  await page.locator('.settings summary').click();
}

test('text 200% and instant animation persist for one browser profile, reach every game frame live, and fit a phone', async () => {
  await withStack(async (stack) => {
    const links: Record<string, string> = {};
    for (const t of TABLES) links[t.game] = (await push(stack, `${root}/packages/games/${t.game}`)).linkToken;
    const b = await browser();
    try {
      const ctx = await b.newContext(PHONE);
      let page = await ctx.newPage();
      await page.goto(stack.shellUrl);
      const base = await applied(page.mainFrame());
      assert.equal(base.motion, 150, 'default animation is 1x');
      await choose(page, 'Text size', '200');
      await choose(page, 'Animation', 'off');
      assert.equal(await page.getByLabel('Vibration').inputValue(), 'light', 'pieces vibrate lightly unless the player says otherwise');
      await choose(page, 'Vibration', 'strong');

      await page.reload();
      const check = async (where: string) => {
        assert.equal(await page.getByLabel('Text size').inputValue(), '200', `${where}: text size selected`);
        assert.equal(await page.getByLabel('Animation').inputValue(), 'off', `${where}: animation selected`);
        assert.equal(await page.getByLabel('Vibration').inputValue(), 'strong', `${where}: vibration selected`);
        assert.deepEqual(await applied(page.mainFrame()), { font: base.font * 2, motion: 0 }, `${where}: shell applies them`);
      };
      await check('after reload');
      await page.close();
      page = await ctx.newPage();
      await page.goto(stack.shellUrl);
      await check('fresh page');
      assert.deepEqual(await overflow(page.mainFrame()), [], 'home at 200%');

      for (const t of TABLES) {
        const { joinUrl } = await createTable(stack, links[t.game], t.seats, t.bots);
        await page.goto(joinUrl);
        assert.deepEqual(await overflow(page.mainFrame()), [], `join page at 200%`);
        await page.locator('input[name=nickname]').fill('t8');
        await page.locator('[data-testid=join]').click();
        // your-turn shows once the frame has drawn, and the shell sends settings before the first frame.
        await page.locator('[data-testid=seat-view][data-your-turn=true]').waitFor();
        const game = page.frames().find((f) => f !== page.mainFrame())!;
        assert.deepEqual(await applied(game), { font: base.font * 2, motion: 0 }, `${t.game} frame applies 200% and instant`);
        const vibration = (v: string) => game.waitForFunction((v: string) => document.documentElement.dataset.vibration === v, v, { timeout: 5000 });
        await vibration('strong');
        await choose(page, 'Vibration', 'off');
        await vibration('off');
        await choose(page, 'Vibration', 'strong');
        await game.waitForFunction(() => document.documentElement.scrollHeight <= innerHeight + 1, null, { timeout: 3000 }).catch(() => {});
        assert.deepEqual(await overflow(page.mainFrame()), [], `${t.game} table at 200%`);
        assert.deepEqual(await overflow(game), [], `${t.game} frame at 200%`);

        await game.evaluate(() => ((window as any).__t8 = true));
        const motion = (ms: string) => game.waitForFunction((v: string) => getComputedStyle(document.documentElement).getPropertyValue('--bgc-motion').trim() === v, ms, { timeout: 5000 });
        await choose(page, 'Animation', '2x');
        await motion('75ms');
        await choose(page, 'Animation', '1x');
        await motion('150ms');
        await choose(page, 'Animation', 'off');
        await motion('0ms');
        // Every piece of game text follows the setting, live: none is pinned in px.
        const big = await textSizes(game);
        await choose(page, 'Text size', '100');
        await game.waitForFunction((px: number) => parseFloat(getComputedStyle(document.documentElement).fontSize) === px, base.font, { timeout: 5000 });
        const small = await textSizes(game);
        assert.equal(small.length, big.length, `${t.game}: the frame redrew while the text size changed`);
        const pinned = big.flatMap((x, i) => (x.px < small[i].px * 1.9 ? [`${x.what} ${small[i].px}->${x.px}px`] : []));
        assert.ok(big.length > 0);
        assert.deepEqual(pinned, [], `${t.game} frame text that does not scale`);
        await choose(page, 'Text size', '200');
        assert.equal(await game.evaluate(() => (window as any).__t8), true, `${t.game} frame changed without a reload`);
      }
      await ctx.close();

      const other = await b.newContext(PHONE);
      const p2 = await other.newPage();
      await p2.goto(stack.shellUrl);
      assert.equal(await p2.getByLabel('Text size').inputValue(), '100', 'another player keeps default text');
      assert.equal(await p2.getByLabel('Animation').inputValue(), '1x', 'another player keeps default animation');
      const wide = await b.newPage({ viewport: { width: 1280, height: 800 } });
      await wide.goto(stack.shellUrl);
      await wide.locator('.settings summary').click();
      assert.equal(await wide.getByLabel('Vibration').count(), 0, 'a computer with no touch screen has no vibration to set');
      await wide.close();
      assert.deepEqual(await applied(p2.mainFrame()), base);
      await other.close();
    } finally {
      await b.close();
    }
  });
});
