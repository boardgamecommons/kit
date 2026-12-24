// A small game with dice on the real shell: what the table shows once the dice lie still is what the rules rolled, on both renderers.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import type { Frame as Page_, Page } from 'playwright-core';
import { api, browser, confirmMove, createTable, push, root, waitSeq, waitYourTurn, withStack } from '../../../checks/lib.ts';

const dir = `${root}/packages/presentation/test/dice-game`;
const shot = (page: Page, name: string) => process.env.SHOTS && page.screenshot({ path: `${process.env.SHOTS}/${name}.png` });
const shown = (game: Page_) => game.locator('[data-die]').evaluateAll((els) => els.map((e) => [Number((e as HTMLElement).dataset.face), Number((e as HTMLElement).dataset.rolls)]));
const undo = (page: Page) => page.getByRole('button', { name: /undo/i });

test('dice roll, are kept, roll again and cannot be unrolled', { timeout: 240_000 }, async () => {
  await withStack(async (stack) => {
    const { linkToken } = await push(stack, dir);
    const b = await browser();
    try {
      for (const [graphics, size] of [['Compatibility', { width: 390, height: 844 }], ['Ultra', { width: 1440, height: 900 }]] as const) {
        const ctx = await b.newContext({ viewport: size });
        const page = await ctx.newPage();
        const errors: string[] = [];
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
          await page.keyboard.press('Escape');
        }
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
