// Two people at one table see each other point, knock and wave, and see when the other has gone (boardgamecommons#170).
import assert from 'node:assert/strict';
import { test } from 'node:test';
import type { Page } from 'playwright-core';
import { GAMES, browser, createTable, join, openDrawer, push, root, withStack } from '../../../checks/lib.ts';

const shots = process.env.CAPTURE_SCREENSHOTS; // a folder to put pictures in
/** Bare table, as parts of the stage's width and height. */
const BARE = { hearts: [0.4, 0.62], hex: [0.55, 0.05], terraces: [0.1, 0.97] } as const;

const game = (page: Page) => page.frameLocator('iframe[data-testid=game-frame], iframe').first();
const canvas = (page: Page) => game(page).locator('canvas.hands');
/** The other players' hands on this page now, as `seat:pose`. */
const hands = (page: Page) => canvas(page).evaluate((el: HTMLElement) => el.dataset.hands ?? '');
/** Keeps every pose a page has shown: a wave is over in a moment. */
const watch = (page: Page) => canvas(page).evaluate((el: HTMLElement) => {
  const seen: string[] = ((el as any).seen = []);
  new MutationObserver(() => seen.push(el.dataset.hands ?? '')).observe(el, { attributeFilter: ['data-hands'] });
});
const forget = (page: Page) => canvas(page).evaluate((el: any) => void (el.seen.length = 0));
const seen = (page: Page): Promise<string[]> => canvas(page).evaluate((el: any) => el.seen);
const sees = async (page: Page, what: string) => {
  for (const end = Date.now() + 8000; Date.now() < end; await page.waitForTimeout(40)) if ((what === '' ? [await hands(page)] : await seen(page)).includes(what)) return;
  assert.fail(`wanted ${what || 'no hands'}, saw ${[...new Set(await seen(page))]}`);
};
const place = async (page: Page, [x, y]: readonly [number, number]) => {
  const box = (await game(page).locator('.stage').boundingBox())!;
  return [box.x + box.width * x, box.y + box.height * y] as const;
};

test('two people at each game see each other point, knock and wave, and see who has gone', async () => {
  await withStack(async (stack) => {
    const b = await browser();
    try {
      for (const name of GAMES) {
        const { linkToken } = await push(stack, `${root}/packages/games/${name}`);
        const seats = name === 'hearts' ? 4 : 2;
        const table = await createTable(stack, linkToken, seats, name === 'hearts' ? [2, 3] : []);
        const open = async (nickname: string) => {
          const { token } = await join(stack, table.tableId, nickname);
          const page = await (await b.newContext({ viewport: { width: 1280, height: 800 } })).newPage();
          await page.addInitScript(([id, seat]) => {
            localStorage.setItem('bgc:seats', JSON.stringify({ [id]: JSON.parse(seat) }));
            // A hidden page, without needing the browser to hide one.
            let hidden = false;
            Object.defineProperty(document, 'hidden', { get: () => hidden });
            (window as any).hide = (on: boolean) => ((hidden = on), document.dispatchEvent(new Event('visibilitychange')));
          }, [table.tableId, JSON.stringify({ token, nickname, game: name })]);
          return page;
        };
        const ana = await open('Ana');
        const ben = await open('Ben');
        for (const page of [ana, ben]) await page.goto(table.joinUrl);
        for (const page of [ana, ben]) await game(page).locator('canvas.hands').waitFor();
        await watch(ben);

        const [x, y] = await place(ana, BARE[name]);
        await ana.mouse.move(x, y);
        await ana.mouse.down();
        await sees(ben, 's0:point');
        if (shots) await ben.screenshot({ path: `${shots}/${name}-point.png` });
        for (const dx of [40, -10, 40, -10, 40]) await ana.mouse.move(x + dx, y, { steps: 3 });
        await sees(ben, 's0:open');
        await game(ben).getByText('Ana waved').waitFor({ state: 'attached' });
        await ana.mouse.up();
        await sees(ben, '');
        await ana.mouse.click(x, y);
        await sees(ben, 's0:fist');
        await sees(ben, '');
        assert.equal(await hands(ana), '', 'nobody sees a hand of their own come back');
        if (name !== 'hex') continue;

        // A muted player's hand never appears, and they aren't told.
        await openDrawer(ben);
        await ben.locator('[data-testid=person-s0]').click();
        await ben.locator('[data-testid=mute-player]').click();
        await ana.mouse.move(x, y);
        await forget(ben);
        await ana.mouse.down();
        await ben.waitForTimeout(800);
        assert.deepEqual(await seen(ben), []);
        await ben.locator('[data-testid=mute-player]').click();
        await ana.mouse.move(x + 30, y);
        await sees(ben, 's0:point');
        await ana.mouse.up();
        await sees(ben, '');

        // Turned off, nothing leaves the page.
        const setting = ana.locator('[data-testid=setting-share-touch]');
        await ana.locator('details.settings summary').click();
        await setting.click();
        assert.equal(await setting.getAttribute('aria-checked'), 'false');
        if (shots) await ana.screenshot({ path: `${shots}/setting.png` });
        await ana.keyboard.press('Escape');
        await forget(ben);
        await ana.mouse.click(x, y);
        await ben.waitForTimeout(800);
        assert.deepEqual(await seen(ben), []);

        // Hidden for a moment is nothing. Hidden for longer is away, and gone is offline.
        const absent = ben.locator('[data-testid=absent-s0]');
        await ana.evaluate(() => (window as any).hide(true));
        await ben.waitForTimeout(500);
        assert.equal(await absent.count(), 0);
        await absent.getByText('Away').waitFor({ timeout: 6000 });
        await ben.locator('[data-testid=waiting-absent]', { hasText: 'Away' }).waitFor();
        if (shots) await ben.screenshot({ path: `${shots}/away.png` });
        await ana.evaluate(() => (window as any).hide(false));
        await absent.waitFor({ state: 'detached' });
        // Flicking between pages ends on what is true.
        for (let i = 0; i < 21; i++) await ana.evaluate((on) => (window as any).hide(on), i % 2 === 0);
        await absent.getByText('Away').waitFor({ timeout: 6000 });
        await ana.evaluate(() => (window as any).hide(false));
        await absent.waitFor({ state: 'detached' });
        await ana.close();
        await absent.getByText('Offline').waitFor({ timeout: 6000 });
      }
    } finally {
      await b.close();
    }
  });
});
