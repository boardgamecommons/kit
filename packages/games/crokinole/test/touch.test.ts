import { test } from 'node:test';
import assert from 'node:assert/strict';
import { join } from 'node:path';
import { browser, createTable, drawn, push, waitSeq, waitYourTurn, withStack } from '../../../../checks/lib.ts';
import type { Flick } from '../src/index.ts';

test('touch cancels, releases equal strokes at different speeds, then returns to Precision', async () => {
  await withStack(async stack => {
    const { linkToken } = await push(stack, join(import.meta.dirname, '..'));
    const { joinUrl } = await createTable(stack, linkToken, 2, [1]);
    const b = await browser();
    try {
      const page = await b.newPage({ viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true, reducedMotion: 'reduce' });
      const moves: Flick[] = [];
      await page.exposeFunction('recordFlick', (m: Flick) => moves.push(m));
      await page.addInitScript(() => {
        const send = MessagePort.prototype.postMessage;
        MessagePort.prototype.postMessage = function (message, ...args) {
          if (message?.t === 'propose') (window as any).recordFlick(message.move);
          return Reflect.apply(send, this, [message, ...args]);
        };
      });
      await page.goto(joinUrl);
      await page.locator('input[name=nickname]').fill('Pat');
      await page.locator('[data-testid=join]').click();
      await waitYourTurn(page);
      const game = page.frameLocator('iframe[data-testid=game-frame]');
      const toggle = game.getByRole('button', { name: 'Natural Flick' });
      const pad = game.getByRole('slider', { name: 'Strength' });
      const first = Number(await page.locator('[data-testid=seat-view]').getAttribute('data-seq'));
      assert.equal(await toggle.getAttribute('aria-pressed'), 'false');
      await drawn(page);
      await toggle.tap();
      await game.getByText('↑ Swipe').waitFor();
      const cdp = await page.context().newCDPSession(page);
      const swipe = async (ms: number, action: 'cancel' | 'pull' | 'release' = 'release') => {
        const box = (await pad.boundingBox())!;
        const start = Date.now() / 1000;
        for (let i = 0; i <= 7; i++) {
          await cdp.send('Input.dispatchTouchEvent', {
            type: i === 0 ? 'touchStart' : i < 7 ? 'touchMove' : action === 'cancel' ? 'touchCancel' : 'touchEnd',
            touchPoints: i === 7 ? [] : [{ x: box.x + box.width / 2 + 38 + i, y: box.y + box.height / 2 + (action === 'pull' ? -210 + 12 * i : -12 * i) }],
            timestamp: start + (i === 7 ? 6 * ms + 2 : i * ms) / 1000,
          });
        }
      };
      await swipe(16, 'cancel');
      await game.locator('[data-slider="Strength"][aria-valuenow="0"]').waitFor();
      assert.equal(moves.length, 0);
      for (const ms of [24, 10]) {
        await swipe(ms);
        await waitSeq(page, first + (ms === 24 ? 2 : 4));
        await game.locator(`[data-item="disc:${ms === 24 ? 2 : 4}"][aria-label="Take aim with your disc"]`).waitFor();
        await game.getByText('↑ Swipe').waitFor();
        await drawn(page);
      }
      console.log('Touch proposals', moves);
      assert.equal(moves.length, 2);
      assert.ok(moves[0].power < moves[1].power);
      assert.ok(moves.every(m => Math.abs(m.angle - m.from - 480) <= 10));
      await game.getByRole('button', { name: 'Precision' }).tap();
      await game.getByText('Strength', { exact: true }).waitFor();
      const board = (await game.locator('.aim-surface').boundingBox())!;
      await page.touchscreen.tap(board.x + board.width / 2, board.y + board.height * 0.45);
      await game.locator('[data-testid=guide]').waitFor();
      const disc = (await game.locator('[data-item^="disc:"][aria-label="Flick your disc"]').boundingBox())!;
      await page.touchscreen.tap(disc.x + disc.width / 2, disc.y + disc.height / 2);
      await waitSeq(page, first + 6);
      assert.equal(moves[2].power, 40);
      await pad.press('ArrowUp');
      await pad.press('Enter');
      await waitSeq(page, first + 8);
      assert.equal(moves[3].power, 1);
      await game.getByText('Strength', { exact: true }).waitFor();
      await drawn(page);
      await swipe(16, 'pull');
      await waitSeq(page, first + 10);
      assert.equal(moves[4].power, 14);
      assert.ok(Math.abs(moves[4].angle - moves[4].from + 480) <= 10);
    } finally {
      await b.close();
    }
  });
});
