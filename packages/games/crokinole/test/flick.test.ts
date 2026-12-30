import { test } from 'node:test';
import assert from 'node:assert/strict';
import { join } from 'node:path';
import { browser, createTable, push, waitSeq, waitYourTurn, withStack } from '../../../../checks/lib.ts';

test('a swipe from the disc plays once on Standard, Skip replay catches up and reduced motion stays still', async () => {
  await withStack(async stack => {
    const { linkToken } = await push(stack, join(import.meta.dirname, '..'));
    const { joinUrl } = await createTable(stack, linkToken, 2, [1]);
    const b = await browser();
    try {
      const page = await b.newPage({ viewport: { width: 1280, height: 800 } });
      const errors: string[] = [];
      page.on('pageerror', e => errors.push(e.message));
      await page.addInitScript(() => {
        if (self.origin !== 'null') localStorage.setItem('bgc:settings', JSON.stringify({ text: 100, graphics: 'standard', motion: '1x' }));
      });
      await page.goto(joinUrl);
      await page.locator('input[name=nickname]').fill('Pat');
      await page.locator('[data-testid=join]').click();
      await waitYourTurn(page);
      const game = page.frameLocator('iframe[data-testid=game-frame]');
      await game.locator('.stage[data-renderer=pixi]').waitFor();
      const seq = () => page.locator('[data-testid=seat-view]').getAttribute('data-seq').then(Number);
      const first = await seq();
      const disc = (await game.locator('[data-item="disc:0"]').boundingBox())!;
      const x = disc.x + disc.width / 2, y = disc.y + disc.height / 2;
      // Slide along the arc, draw back, then return to the disc to cancel.
      const place = game.getByRole('slider', { name: 'Place on your line' });
      await page.mouse.move(x, y);
      await page.mouse.down();
      await page.mouse.move(x + 44, y - 4, { steps: 4 });
      await game.locator('[data-slider="Place on your line"]:not([aria-valuenow="0"])').waitFor();
      await page.mouse.move(x + 44, y + 42, { steps: 3 });
      await game.locator('[data-testid=guide]').waitFor();
      await page.mouse.move(x + 44, y - 4);
      await page.mouse.up();
      await game.locator('[data-slider="Place on your line"][aria-valuenow="0"]').waitFor();
      assert.equal(await place.getAttribute('aria-valuenow'), '0');
      assert.equal(await seq(), first);
      await page.mouse.move(x, y);
      await page.mouse.down();
      await page.mouse.move(x + 15, y - 120);
      await game.locator('[data-testid=guide]').waitFor();
      await page.mouse.up();
      const skip = game.getByRole('button', { name: 'Skip replay' });
      await skip.waitFor();
      await waitSeq(page, first + 2);
      await skip.click();
      const strength = game.getByRole('slider', { name: 'Strength' });
      await strength.waitFor();
      assert.equal(await seq(), first + 2);
      await game.locator('[data-asleep]').waitFor({ state: 'attached' });
      await page.emulateMedia({ reducedMotion: 'reduce' });
      await strength.press('Enter');
      await waitSeq(page, first + 4);
      await strength.waitFor();
      assert.equal(await skip.count(), 0);
      assert.deepEqual(errors, []);
    } finally {
      await b.close();
    }
  });
});
