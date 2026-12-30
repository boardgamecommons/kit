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
        const points: number[][] = (window as any).stroke = [];
        for (const type of ['pointerdown', 'pointermove', 'pointerup', 'pointercancel'] as const) {
          window.addEventListener(type, e => {
            if (e.type === 'pointerdown') points.length = 0;
            for (const p of [...(e.getCoalescedEvents?.() ?? []), e]) points.push([p.clientX, p.clientY, p.timeStamp]);
          }, true);
        }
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
      const frame = page.frames().find(f => f !== page.mainFrame())!;
      const cdp = await page.context().newCDPSession(page);
      const swipe = async (ms: number, action: 'cancel' | 'pull' | 'release' = 'release') => {
        const box = (await pad.boundingBox())!;
        await frame.evaluate(() => { (window as any).stroke.length = 0; });
        const start = Date.now() / 1000;
        for (let i = 0; i <= 7; i++) {
          const x = box.x + box.width / 2 + 38 + i;
          await cdp.send('Input.dispatchTouchEvent', {
            type: i === 0 ? 'touchStart' : i < 7 ? 'touchMove' : action === 'cancel' ? 'touchCancel' : 'touchEnd',
            touchPoints: i === 7 ? [] : [{ x, y: box.y + box.height / 2 + (action === 'pull' ? -210 + 12 * i : -12 * i) }],
            timestamp: start + (i === 7 ? 6 * ms + 2 : i * ms) / 1000,
          });
          // CDP acknowledges dispatch before the out-of-process frame necessarily handles it.
          // Keep the supplied sample times, but let the frame receive each point before lifting.
          if (i < 7) await frame.waitForFunction(x => Math.abs((window as any).stroke.at(-1)?.[0] - x) < 0.5, x);
        }
        console.log('Touch samples', ms, box, await frame.evaluate(() => (window as any).stroke));
      };
      await swipe(16, 'cancel');
      await game.locator('[data-slider="Strength"][aria-valuenow="0"]').waitFor();
      assert.equal(moves.length, 0);
      for (const ms of [24, 10]) {
        await swipe(ms);
        console.log('Proposed before waiting for the host', moves);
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

      // The mode controls must remain reachable after rotating with enlarged text.
      for (const text of [100, 200]) {
        if (text === 200) {
          await page.locator('.settings summary').click();
          await page.getByLabel('Text size').selectOption('200');
          await page.locator('.settings summary').click();
        }
        for (const [width, height] of [[375, 812], [844, 390], [1280, 800]]) {
          await page.setViewportSize({ width, height });
          await game.locator(width > height ? '.flick-modes[data-wide]' : '.flick-modes:not([data-wide])').waitFor();
          await drawn(page);
          const issues = await game.locator('.aim').evaluate(aim => {
            const modes = [...aim.querySelectorAll('button')];
            const stage = aim.getBoundingClientRect();
            const wide = stage.width > stage.height;
            const radius = wide ? stage.width * 342 / 1200 : stage.width * 206 / 420;
            const cx = stage.left + stage.width / 2;
            const cy = stage.top + stage.height * (wide ? 0.5 : 324 / 690);
            const items = document.querySelectorAll('.flick-mode, .aim-word, .label, [data-slider="Strength"], [data-item^="seat:"]');
            const problems: string[] = [];
            const word = aim.querySelector('.aim-word')!.getBoundingClientRect();
            for (const label of document.querySelectorAll('.label')) {
              const b = label.getBoundingClientRect();
              if (b.left < word.right && b.right > word.left && b.top < word.bottom && b.bottom > word.top) problems.push('rail over score');
            }
            for (const mode of modes) {
              const r = mode.getBoundingClientRect();
              if (r.left < 0 || r.right > innerWidth || r.top < 0 || r.bottom > innerHeight || r.height < 44) problems.push('viewport');
              if (Math.hypot(Math.max(r.left - cx, cx - r.right, 0), Math.max(r.top - cy, cy - r.bottom, 0)) < radius) problems.push('board');
              for (const item of items) {
                const b = item.getBoundingClientRect();
                if (item !== mode && b.left < r.right && b.right > r.left && b.top < r.bottom && b.bottom > r.top) problems.push(item.className);
              }
            }
            return problems;
          });
          assert.deepEqual(issues, [], `${width} at ${text}%`);
        }
      }
    } finally {
      await b.close();
    }
  });
});
