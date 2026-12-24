// A rack of tiles on the real shell: read and picked from on a phone, on a wide table and in High Contrast.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { api, browser, confirmMove, createTable, push, root, waitSeq, waitYourTurn, withStack } from '../../../checks/lib.ts';

const dir = `${root}/packages/presentation/test/tiles-game`;

test('a rack of 14 tiles is read and picked from', { timeout: 180_000 }, async () => {
  await withStack(async (stack) => {
    const { linkToken } = await push(stack, dir);
    const b = await browser();
    try {
      for (const [name, context] of [
        // A full browser on a pretend sharp screen lays the game's frame out at half its size, so the phone here has a plain one.
        ['phone', { viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true }],
        ['wide', { viewport: { width: 1440, height: 900 } }],
        ['contrast', { viewport: { width: 390, height: 844 }, contrast: 'more' }],
      ] as const) {
        const ctx = await b.newContext(context);
        const page = await ctx.newPage();
        page.setDefaultTimeout(10_000);
        const errors: string[] = [];
        page.on('pageerror', (e) => errors.push(String(e)));
        page.on('console', (m) => m.type() === 'error' && errors.push(m.text()));
        const { tableId, joinUrl } = await createTable(stack, linkToken, 2, [1]);
        await page.goto(joinUrl);
        await page.locator('input[name=nickname]').fill('tiles');
        await page.locator('[data-testid=join]').click();
        await waitYourTurn(page);
        const game = page.frames().find((f) => f !== page.mainFrame())!;
        const rack = game.locator('[data-rack]');
        await rack.first().waitFor();
        assert.equal(await rack.count(), 14);
        const boxes = await rack.evaluateAll((els) => els.map((e) => e.getBoundingClientRect()).map(({ x, y, width, height }) => ({ x, y, width, height })));
        for (const r of boxes) assert.ok(r.width >= 44 && r.height >= 44, `${name}: ${r.width} by ${r.height}`);
        for (const l of await rack.evaluateAll((els) => els.map((e) => e.getAttribute('aria-label')!))) assert.match(l, /^([1-9] (characters?|dots?|bamboo)|(East|South|West|North) wind|(Red|Green|White) dragon)/);
        // Each one a finger can hit by itself: the middle of each target belongs to that target.
        assert.deepEqual(await rack.evaluateAll((els) => els.map((e) => { const r = e.getBoundingClientRect(); return document.elementFromPoint(r.x + r.width / 2, r.y + r.height / 2)?.closest('[data-rack]') === e; })), Array(14).fill(true));
        const fetched = () => game.evaluate(() => performance.getEntriesByType('resource').filter((e) => e.name.endsWith('.webp')).length);
        for (let ms = 0; name !== 'contrast' && !(await fetched()) && ms < 5000; ms += 100) await page.waitForTimeout(100);
        assert.equal(await fetched(), name === 'contrast' ? 0 : 1, `${name}: one picture for every face, and none in High Contrast`);
        for (let k = 0; k < 3; k++) {
          const tile = rack.nth(k * 5);
          const label = (await tile.getAttribute('aria-label'))!.split(',')[0];
          if (name === 'phone') await tile.tap();
          else await tile.click();
          await confirmMove(page);
          await waitSeq(page, k * 2 + 1, k * 2 + 2);
          assert.ok(((await game.locator('#board-facts').textContent()) ?? '').includes(`${label}, put down`));
          await waitYourTurn(page);
          await rack.nth(13).waitFor();
        }
        assert.match((await game.locator('#board-facts').textContent())!, /Pot, 30: 1 of 25, 1 of 5/);
        assert.equal((await api(stack, 'GET', `/api/v1/tables/${tableId}/log`)).body.log.length >= 6, true);
        if (process.env.SHOTS) {
          await rack.nth(3).click();
          await page.waitForTimeout(900);
          await page.screenshot({ path: `${process.env.SHOTS}/tiles-${name}.png` });
        }
        assert.deepEqual(errors, []);
        await ctx.close();
      }
    } finally {
      await b.close();
    }
  });
});
