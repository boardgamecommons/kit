// A small game with dice on the real shell: what the table shows once the dice lie still is what the rules rolled, on both renderers.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import type { Frame as Page_, Page } from 'playwright-core';
import { PNG } from 'pngjs';
import { api, browser, confirmMove, createTable, push, root, waitSeq, waitYourTurn, withStack } from '../../../checks/lib.ts';

const dir = `${root}/packages/presentation/test/dice-game`;
const shot = (page: Page, name: string) => process.env.SHOTS && page.screenshot({ path: `${process.env.SHOTS}/${name}.png` });
const shown = (game: Page_) => game.locator('[data-die]').evaluateAll((els) => els.map((e) => [Number((e as HTMLElement).dataset.face), Number((e as HTMLElement).dataset.rolls)]));
/** The colour of the tray, just inside its left edge. */
const tray = async (page: Page, game: Page_) => {
  const { x, y, width, height } = (await game.locator('.stage canvas').first().boundingBox())!;
  const png = PNG.sync.read(await page.screenshot({ clip: { x: x + width * 0.12, y: y + height * 0.55, width: 1, height: 1 } }));
  return [...png.data.subarray(0, 3)];
};
const undo = (page: Page) => page.getByRole('button', { name: /undo/i });

test('dice roll, are kept, roll again and cannot be unrolled', { timeout: 240_000 }, async () => {
  await withStack(async (stack) => {
    const { linkToken } = await push(stack, dir);
    const b = await browser();
    try {
      for (const [graphics, size, contrast] of [['Compatibility', { width: 390, height: 844 }, 'no-preference'], ['Ultra', { width: 1440, height: 900 }, 'no-preference'], ['High contrast', { width: 390, height: 844 }, 'more']] as const) {
        const ctx = await b.newContext({ viewport: size, contrast });
        const page = await ctx.newPage();
        const errors: string[] = [];
        await page.addInitScript(() => {
          const start = AudioBufferSourceNode.prototype.start;
          ((window as any).played = [] as number[]);
          AudioBufferSourceNode.prototype.start = function (...a) {
            (window as any).played.push(this.buffer?.duration);
            return start.apply(this, a);
          };
        });
        page.on('pageerror', (e) => errors.push(String(e)));
        page.on('console', (m) => m.type() === 'error' && errors.push(m.text()));
        const { tableId, joinUrl } = await createTable(stack, linkToken, 1);
        await page.goto(joinUrl);
        await page.locator('input[name=nickname]').fill('dice');
        await page.locator('[data-testid=join]').click();
        await waitYourTurn(page);
        const game = page.frames().find((f) => f !== page.mainFrame())!;
        await game.locator('.mirror').waitFor();
        if (graphics === 'Ultra') {
          await page.getByRole('button', { name: 'Display' }).click();
          await game.getByRole('radio', { name: 'Ultra' }).click();
          await game.locator('.stage[data-renderer=pixi] .stage-canvas canvas').waitFor();
          // Compatibility stands in until PixiJS has drawn, and its canvas goes then: measured on its way out, it has no box.
          await game.waitForFunction(() => document.querySelectorAll('.stage canvas').length === 1);
          await page.keyboard.press('Escape');
        }
        // The tray is the wood the game imported, and no other wood was fetched. High contrast has a flat colour and no picture.
        const wood = contrast === 'no-preference';
        for (let ms = 0; wood && (await tray(page, game))[0] < 60 && ms < 5000; ms += 100) await page.waitForTimeout(100);
        const [r, green, blue] = await tray(page, game);
        assert.equal(r > green && green > blue, wood, `${graphics}: the tray is ${[r, green, blue]}`);
        assert.deepEqual(await game.evaluate(() => performance.getEntriesByType('resource').map((e) => e.name.split('/').at(-1)!.replace(/-[A-Z0-9]+(?=\.webp)/, '')).filter((n) => n.endsWith('.webp'))), wood ? ['walnut.webp'] : []);
        const play = async (label: RegExp, seq: number) => {
          await game.getByRole('button', { name: label }).click();
          await confirmMove(page);
          await waitSeq(page, seq);
        };
        const rolled = async () => ((await api(stack, 'GET', `/api/v1/tables/${tableId}/log`)).body.log as { events: { type: string; dice?: number[] }[] }[]).flatMap((e) => e.events).filter((e) => e.type === 'rolled').at(-1)!.dice!;
        await play(/^Roll/, 1);
        for (let i = 0; i < 6; i++) await shot(page, `${graphics}-roll-${i}`);
        assert.deepEqual(await shown(game), (await rolled()).map((v) => [v, 1]));
        assert.equal(await undo(page).filter({ visible: true }).and(page.locator(':enabled')).count(), 0, 'a roll cannot be undone');
        assert.ok((await game.evaluate(() => (window as any).played as number[])).some((s) => Math.abs(s - 0.32) < 0.005), `${graphics}: the recorded roll was heard`);
        await play(/^Die 2/, 2);
        await undo(page).first().waitFor();
        const before = await shown(game);
        await play(/^Roll/, 3);
        const after = await shown(game);
        assert.deepEqual(after, (await rolled()).map((v, i) => [v, i === 1 ? 1 : 2]));
        assert.deepEqual(after[1], before[1], 'the kept die lies as it was');
        await page.waitForTimeout(1300);
        await shot(page, `${graphics}-rest`);
        assert.deepEqual(errors, []);
        await ctx.close();
      }
    } finally {
      await b.close();
    }
  });
});
