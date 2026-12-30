// The Bridge table on the PixiJS stage in a real browser: it draws only while something moves, a card leans under the mouse and goes flat again,
// and a dropped card is played, all under the real frame CSP. How far and how fast is in cards.test.ts, as plain numbers.
// BGC_SHOTS=<folder> keeps pictures of each step.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import type { Frame } from 'playwright-core';
import { browser, confirmMove, createTable, push, root, waitSeq, waitYourTurn, withStack } from '../../../checks/lib.ts';

const asleep = (frame: Frame) => frame.locator('.stage-canvas[data-asleep]').waitFor({ state: 'attached', timeout: 60_000 });
/** A loop that never ends always has its next frame asked for, however slow the machine. Says if the game ever had none, and how often WebGL drew.
 * The figures blink by chance, on a loop of their own that ends, so one moment is asked for and not a whole quiet second. */
const idle = (frame: Frame) =>
  frame.evaluate(async () => {
    const { requestAnimationFrame: ask, cancelAnimationFrame: drop } = window;
    const asked = new Set<number>();
    window.requestAnimationFrame = (f) => {
      const id = ask((now) => {
        f(now);
        asked.delete(id);
      });
      asked.add(id);
      return id;
    };
    window.cancelAnimationFrame = (id) => (asked.delete(id), drop(id));
    let drawn = 0;
    const gl = WebGL2RenderingContext.prototype;
    const { drawElements, clear } = gl;
    gl.drawElements = function (...a) { drawn++; drawElements.apply(this, a); };
    gl.clear = function (...a) { drawn++; clear.apply(this, a); };
    // Whatever was asked for before now has run, and has asked again if it means to go on.
    for (let i = 0; i < 2; i++) await new Promise((done) => ask(done));
    const until = performance.now() + 10_000;
    while (asked.size && performance.now() < until) await new Promise((done) => setTimeout(done, 20));
    const rested = !asked.size;
    await new Promise((done) => setTimeout(done, 1000));
    Object.assign(window, { requestAnimationFrame: ask, cancelAnimationFrame: drop });
    Object.assign(gl, { drawElements, clear });
    return { rested, drawn };
  });

test('the stage sleeps while nothing moves, wakes for a finger, and a dropped card is played', { timeout: 480_000 }, async () => {
  await withStack(async (stack) => {
    const b = await browser();
    try {
      const { linkToken } = await push(stack, `${root}/packages/games/bridge`);
      const { joinUrl } = await createTable(stack, linkToken, 4, [1, 2, 3]);
      const page = await b.newPage({ viewport: { width: 1280, height: 860 } });
      const errors: string[] = [];
      page.on('console', (m) => m.type() === 'error' && errors.push(m.text()));
      page.on('pageerror', (e) => errors.push(String(e)));
      const shot = async (name: string) => process.env.BGC_SHOTS && (await page.screenshot({ path: `${process.env.BGC_SHOTS}/${name}.png` }));
      await page.goto(joinUrl);
      await page.locator('input[name=nickname]').fill('Sam');
      await page.locator('[data-testid=join]').click();
      await waitYourTurn(page);
      const frame = page.frames().find((f) => f !== page.mainFrame())!;
      // Headless browsers draw WebGL in software, which starts on Compatibility.
      await frame.evaluate(() => dispatchEvent(new CustomEvent('bgc:settings', { detail: { graphics: 'ultra' } })));
      await frame.locator('.stage-canvas canvas').waitFor();
      await asleep(frame);
      await shot('bids');
      assert.deepEqual(await idle(frame), { rested: true, drawn: 0 }, 'an idle table asks for no frames and draws none');

      // A bid of seven, in a suit their partner hasn't named, leaves this player to play the hand. A dummy would only look on.
      let bid = '7-C';
      for (const strain of ['D', 'H', 'S', 'N']) if (!(await frame.locator(`[data-call$="-${strain}"][aria-label*="bid by Bot 2"]`).count())) bid = `7-${strain}`;
      const cards = frame.locator('[data-item^="hand:"][data-legal=true], [data-item^="open:"][data-legal=true]');
      const pass = frame.locator('[data-call=pass][data-legal=true]');
      const seqNow = async () => Number(await page.locator('[data-testid=seat-view]').getAttribute('data-seq'));
      for (let call = frame.locator(`[data-call="${bid}"]`); !(await cards.count()); call = pass) {
        const at = await seqNow();
        await call.click();
        await confirmMove(page);
        // The bots may have made theirs too by now.
        await waitSeq(page, at + 1, 9999);
        await waitYourTurn(page);
        await cards.or(pass).first().waitFor();
      }
      await asleep(frame);
      await shot('hand');
      const box = (await cards.first().boundingBox())!;
      const name = (await cards.first().getAttribute('data-item'))!;
      await page.mouse.move(box.x + box.width * 0.2, box.y + box.height * 0.3);
      await frame.locator('.stage-canvas:not([data-asleep])').waitFor({ state: 'attached' });
      await asleep(frame);
      await shot('lean');
      await page.mouse.move(5, 5);
      await page.waitForTimeout(50);
      await asleep(frame);

      const seq = await seqNow();
      await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
      await page.mouse.down();
      const stage = (await frame.locator('.stage').boundingBox())!;
      await page.mouse.move(stage.x + stage.width * 0.45, stage.y + stage.height * 0.6, { steps: 12 });
      await shot('held');
      await page.mouse.up();
      await waitSeq(page, seq + 1, 9999);
      await shot('played');
      await frame.locator(`[data-item="${name}"]`).waitFor({ state: 'detached' });
      await waitYourTurn(page);
      await asleep(frame);
      await shot('after');
      assert.deepEqual(errors, []);
    } finally {
      await b.close();
    }
  });
});
