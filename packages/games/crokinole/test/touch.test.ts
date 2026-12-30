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
      await page.addInitScript(() => {
        const points: { type: string; x: number; y: number; time: number; target: string }[] = (window as any).stroke = [];
        for (const type of ['pointerdown', 'pointermove', 'pointerup', 'pointercancel'] as const) {
          window.addEventListener(type, e => {
            if (e.type === 'pointerdown') points.length = 0;
            const samples = e.getCoalescedEvents?.() ?? [];
            for (const p of samples.length ? samples : [e]) points.push({
              type: e.type, x: p.clientX, y: p.clientY, time: p.timeStamp, target: (e.target as Element).className,
            });
          }, true);
        }
        const proposals: Flick[] = (window as any).proposals = [];
        const send = MessagePort.prototype.postMessage;
        MessagePort.prototype.postMessage = function (message, ...args) {
          if (message?.t === 'propose') proposals.push(message.move);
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
      const iframe = page.locator('iframe[data-testid=game-frame]');
      const frame = (await (await iframe.elementHandle()).contentFrame())!;
      const proposals = (): Promise<Flick[]> => frame.evaluate(() => (window as any).proposals);
      const cdp = await page.context().newCDPSession(page);
      let lastEnd = 0;
      const swipe = async (ms: number, action: 'cancel' | 'pull' | 'release' = 'release') => {
        await waitYourTurn(page);
        await drawn(page);
        const surface = game.locator('.aim-surface');
        const startPoint = await pad.evaluate((slider, pull) => {
          const r = slider.getBoundingClientRect();
          const x = r.left + r.width / 2 + 38;
          const y = r.top + r.height / 2 - (pull ? 210 : 0);
          const area = document.querySelector('.aim-surface')!.getBoundingClientRect();
          return { x: x - area.left, y: y - area.top };
        }, action === 'pull');
        await surface.tap({ position: startPoint, trial: true });
        const box = (await surface.boundingBox())!;
        const x = box.x + startPoint.x, y = box.y + startPoint.y;
        await frame.evaluate(() => { (window as any).stroke.length = 0; });
        const start = Math.max(Date.now(), lastEnd + 1);
        lastEnd = start + 6 * ms + 2;
        const direction = action === 'pull' ? 1 : -1;
        for (let i = 0; i <= 7; i++) {
          await cdp.send('Input.dispatchTouchEvent', {
            type: i === 0 ? 'touchStart' : i < 7 ? 'touchMove' : action === 'cancel' ? 'touchCancel' : 'touchEnd',
            touchPoints: i === 7 ? [] : [{ x: x + i, y: y + direction * 12 * i }],
            timestamp: (i === 7 ? lastEnd : start + i * ms) / 1000,
          });
          // Chrome can combine moves. Check progress from the actual contact in the frame,
          // independently of the top-level coordinates used to drive CDP.
          if (i % 2 === 0) await frame.waitForFunction(({ direction, i }) => {
            const points = (window as any).stroke;
            return points[0]?.type === 'pointerdown' && direction * (points.at(-1).y - points[0].y) >= i * 12 - 5;
          }, { direction, i });
        }
        await frame.waitForFunction(type => (window as any).stroke.at(-1)?.type === type, action === 'cancel' ? 'pointercancel' : 'pointerup');
      };
      try {
        await swipe(16, 'cancel');
        await game.locator('[data-slider="Strength"][aria-valuenow="0"]').waitFor();
        assert.equal((await proposals()).length, 0);
        for (const ms of [24, 10]) {
          await swipe(ms);
          assert.equal((await proposals()).length, ms === 24 ? 1 : 2, 'one proposal per release');
          await waitSeq(page, first + (ms === 24 ? 2 : 4));
          await game.locator(`[data-item="disc:${ms === 24 ? 2 : 4}"][aria-label="Take aim with your disc"]`).waitFor();
          await game.getByText('↑ Swipe').waitFor();
          await drawn(page);
        }
        const moves = await proposals();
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
        assert.equal((await proposals())[2].power, 40);
        await pad.press('ArrowUp');
        await pad.press('Enter');
        await waitSeq(page, first + 8);
        assert.equal((await proposals())[3].power, 1);
        await game.getByText('Strength', { exact: true }).waitFor();
        await drawn(page);
        await swipe(16, 'pull');
        await waitSeq(page, first + 10);
        const pull = (await proposals())[4];
        assert.equal(pull.power, 14);
        assert.ok(Math.abs(pull.angle - pull.from + 480) <= 10);
      } catch (error) {
        const trace = {
          iframe: await iframe.boundingBox(), pad: await pad.boundingBox(), proposals: await proposals(),
          seq: await page.locator('[data-testid=seat-view]').getAttribute('data-seq'),
          events: await frame.evaluate(() => (window as any).stroke),
        };
        throw new Error(`Touch journey failed: ${JSON.stringify(trace)}`, { cause: error });
      }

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
