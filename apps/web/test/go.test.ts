// Go in a browser. On a 390 px phone, all 361 points of a 19×19 board are put on show by a tap and measured, and a stone is placed for
// real. On a wide screen a 9×9 game is played by dragging and by keyboard, to the count and the end. One push serves both: Go's is slow.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { join } from 'node:path';
import type { Locator } from 'playwright-core';
import { browser, confirmMove, createTable, push, root, waitSeq, withStack, waitYourTurn } from '../../../checks/lib.ts';

test('every point of a 19×19 board can be placed at 390 px through a target of at least 44 px, and a 9×9 game is dragged and typed to its end', { timeout: 240_000 }, async () => {
  await withStack(async (stack) => {
    const { linkToken } = await push(stack, join(root, 'packages/games/go'));
    const { joinUrl } = await createTable(stack, linkToken, 2, [1], { options: { size: 'full' } });
    const b = await browser();
    try {
      const page = await b.newPage({ viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true });
      await page.goto(joinUrl);
      await page.locator('input[name=nickname]').fill('Priya');
      await page.locator('[data-testid=join]').click();
      await waitYourTurn(page);
      const game = page.frameLocator('iframe[data-testid=game-frame]');
      const at = async (id: string) => {
        const box = (await game.locator(`[data-item="${id}"]`).boundingBox())!;
        return [box.x + box.width / 2, box.y + box.height / 2] as const;
      };
      const points = game.locator('[data-point]');
      await points.nth(360).waitFor();

      // Taps spread over the board bring up every part of it. Each point on show is measured, and must be what a finger there would hit.
      const reached = new Set<string>();
      for (const y of [1, 9, 17])
        for (const x of [1, 9, 17]) {
          await page.touchscreen.tap(...(await at(`point:${x},${y}`)));
          await game.locator('[data-item=map]').waitFor();
          const shown = await points.evaluateAll((all) =>
            all.map((e) => {
              const r = e.getBoundingClientRect();
              return { id: (e as HTMLElement).dataset.point!, w: r.width, h: r.height, hit: document.elementFromPoint(r.x + r.width / 2, r.y + r.height / 2) === e, legal: (e as HTMLElement).dataset.legal };
            }),
          );
          for (const p of shown) {
            assert.ok(p.w >= 44 && p.h >= 44, `${p.id} is ${p.w}×${p.h} px`);
            assert.ok(p.hit, `${p.id} is covered`);
            assert.equal(p.legal, 'true', `${p.id} can be placed`);
            reached.add(p.id);
          }
          await page.touchscreen.tap(...(await at('map')));
          await points.nth(360).waitFor();
        }
      assert.equal(reached.size, 361);

      // The first tap lands near, the second corrects it, and Confirm places it.
      await page.touchscreen.tap(...(await at('point:15,3')));
      await game.locator('[data-item=map]').waitFor();
      await page.touchscreen.tap(...(await at('point:16,2')));
      await game.locator('[data-item="point:16,2"][aria-pressed=true]').waitFor();
      await confirmMove(page);
      await waitSeq(page, 1, 2);
      await points.nth(360).waitFor();
      assert.match((await game.locator('[data-item="point:16,2"]').getAttribute('aria-label'))!, /^R17, Black/);

      const wide = await b.newPage({ viewport: { width: 1280, height: 800 } });
      await wide.goto((await createTable(stack, linkToken, 2, [1])).joinUrl);
      await wide.locator('input[name=nickname]').fill('Priya');
      await wide.locator('[data-testid=join]').click();
      await waitYourTurn(wide);
      const board = wide.frameLocator('iframe[data-testid=game-frame]');
      const item = (id: string) => board.locator(`[data-item="${id}"]`);
      const middle = async (what: Locator) => {
        const box = (await what.boundingBox())!;
        return [box.x + box.width / 2, box.y + box.height / 2] as const;
      };
      await item('point:4,4').waitFor();
      await wide.mouse.move(...(await middle(board.locator('.mirror-handle[data-drag]'))));
      await wide.mouse.down();
      await wide.mouse.move(...(await middle(item('point:4,4'))), { steps: 12 });
      await wide.waitForTimeout(250);
      await wide.mouse.up();
      await waitSeq(wide, 1, 2);
      assert.equal(await item('point:4,4').getAttribute('aria-label'), 'E5, Black', 'letting go played it');
      await waitYourTurn(wide);
      // Arrow keys walk the board, and off its edge to Pass.
      await item('point:4,4').focus();
      await wide.keyboard.press('ArrowLeft');
      await wide.keyboard.press('ArrowUp');
      assert.equal(await board.locator(':focus').getAttribute('data-item'), 'point:3,3');
      await item('point:8,8').focus();
      await wide.keyboard.press('ArrowRight');
      assert.equal(await board.locator(':focus').getAttribute('data-item'), 'tag:pass');
      // The bot passes too when it is ahead, and otherwise plays on, so pass until the count.
      for (let k = 0; k < 40 && !(await item('tag:agree').isVisible()); k++) {
        const seq = Number(await wide.locator('[data-testid=seat-view]').getAttribute('data-seq'));
        await item('tag:pass').click();
        await confirmMove(wide);
        await waitSeq(wide, seq + 1, seq + 9);
        await waitYourTurn(wide);
      }
      await item('tag:agree').click();
      await confirmMove(wide);
      // The bot may still mark a stone, which asks for this player's word again.
      const over = board.locator('[data-item^="tag:"]');
      for (let k = 0; k < 10 && (await over.count()) > 0; k++) {
        await wide.waitForTimeout(500);
        if (await wide.locator('[data-testid=seat-view][data-your-turn=true]').isVisible() && (await item('tag:agree').getAttribute('data-legal').catch(() => null)) === 'true') {
          await item('tag:agree').click();
          await confirmMove(wide);
        }
      }
      assert.equal(await over.count(), 0, 'both agreed, so the game is over');
    } finally {
      await b.close();
    }
  });
});
