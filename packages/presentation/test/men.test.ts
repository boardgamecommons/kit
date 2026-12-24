// A small game of men on the real shell: they move, take, jump in chains and are promoted by finger, mouse and keyboard, on both renderers.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import type { Frame as Page_, Page } from 'playwright-core';
import { api, browser, confirmMove, createTable, push, root, waitSeq, waitYourTurn, withStack, type Stack } from '../../../checks/lib.ts';

const dir = `${root}/packages/presentation/test/men-game`;
const shot = (page: Page, name: string) => process.env.SHOTS && page.screenshot({ path: `${process.env.SHOTS}/${name}.png` });
const square = (game: Page_, name: string) => game.locator(`[data-square="${name}"]`);
const label = (game: Page_, name: string) => square(game, name).getAttribute('aria-label');
type At = { x: number; y: number };
const middle = async (game: Page_, name: string): Promise<At> => {
  const b = (await square(game, name).boundingBox())!;
  return { x: b.x + b.width / 2, y: b.y + b.height / 2 };
};

/** Presses, slides and lets go, with a mouse or with a real touch. `midway` happens while the piece is in the air, and says where to go instead. */
async function drag(page: Page, touch: boolean, from: At, to: At, midway?: () => Promise<At>) {
  if (!touch) {
    await page.mouse.move(from.x, from.y);
    await page.mouse.down();
    if (midway) {
      await page.mouse.move(from.x + 30, from.y - 30, { steps: 6 });
      to = await midway();
    }
    await page.mouse.move(to.x, to.y, { steps: 12 });
    await page.waitForTimeout(250);
    return page.mouse.up();
  }
  const cdp = await page.context().newCDPSession(page);
  const send = (type: 'touchStart' | 'touchMove' | 'touchEnd', p?: At) => cdp.send('Input.dispatchTouchEvent', { type, touchPoints: p ? [p] : [] });
  await send('touchStart', from);
  if (midway) {
    for (let i = 1; i <= 6; i++) await send('touchMove', { x: from.x + i * 5, y: from.y - i * 5 });
    to = await midway();
  }
  for (let i = 1; i <= 12; i++) await send('touchMove', { x: from.x + ((to.x - from.x) * i) / 12, y: from.y + ((to.y - from.y) * i) / 12 });
  await page.waitForTimeout(250);
  await send('touchEnd');
}

async function open(page: Page, stack: Stack, linkToken: string, seats: number, bots: number[] = []) {
  const { tableId, joinUrl } = await createTable(stack, linkToken, seats, bots);
  await page.goto(joinUrl);
  await page.locator('input[name=nickname]').fill('men');
  await page.locator('[data-testid=join]').click();
  await waitYourTurn(page);
  page.setDefaultTimeout(8000);
  const game = page.frames().find((f) => f !== page.mainFrame())!;
  await game.locator('.mirror').waitFor();
  return { tableId, game };
}

test('men move, take, jump and are promoted by finger, mouse and keyboard', { timeout: 240_000 }, async () => {
  await withStack(async (stack) => {
    const { linkToken } = await push(stack, dir);
    const b = await browser();
    try {
      for (const [by, graphics, context] of [
        // A full browser on a pretend sharp screen lays the game's frame out at half its size, so the phone here has a plain one.
        ['finger', 'Compatibility', { viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true }],
        ['mouse', 'Ultra', { viewport: { width: 1440, height: 900 } }],
        ['keyboard', 'High contrast', { viewport: { width: 1024, height: 768 }, contrast: 'more' }],
      ] as const) {
        const ctx = await b.newContext(context);
        const page = await ctx.newPage();
        const errors: string[] = [];
        page.on('pageerror', (e) => errors.push(String(e)));
        page.on('console', (m) => m.type() === 'error' && errors.push(m.text()));
        const { tableId, game } = await open(page, stack, linkToken, 1);
        if (graphics === 'Ultra') {
          await page.getByRole('button', { name: 'Display' }).click();
          await game.getByRole('radio', { name: 'Ultra' }).click();
          await game.locator('.stage[data-renderer=pixi] .stage-canvas canvas').waitFor();
          await page.keyboard.press('Escape');
        }
        const pictures = () => game.evaluate(() => performance.getEntriesByType('resource').filter((e) => /\/(king|queen|rook|bishop|knight|pawn|man|crowned)-.*\.webp/.test(e.name)).length);
        if (by !== 'keyboard') await page.waitForFunction(() => true).then(async () => { for (let ms = 0; (await pictures()) < 8 && ms < 5000; ms += 100) await page.waitForTimeout(100); });
        await page.waitForTimeout(300);
        await shot(page, `${by}-start`);
        const moved = async () => ((await api(stack, 'GET', `/api/v1/tables/${tableId}/log`)).body.log as { events: { path: string[]; taken: number }[] }[]).flatMap((e) => e.events).filter((e) => e.path).map((e) => [e.path.join(' '), e.taken]);
        const tap = (name: string) => (by === 'finger' ? square(game, name).tap() : square(game, name).click());
        const lit = async (name: string) => /move here|take it/.test((await label(game, name))!);

        // A finger holds a man from below, clear of it.
        const cell = (await square(game, 'a1').boundingBox())!.width;
        const below = by === 'finger' ? 34 + cell * 1.5 * 0.725 : 0;

        // The rook takes along its file. Let go somewhere the rules refuse, it goes home.
        if (by === 'keyboard') {
          await square(game, 'a1').focus();
          await page.keyboard.press('Enter');
          await game.locator('[data-square="a6"][aria-label*="take it"]').waitFor();
          await shot(page, `${by}-held`);
          for (let i = 0; i < 5; i++) await page.keyboard.press('ArrowUp');
          assert.equal(await game.evaluate(() => (document.activeElement as HTMLElement).dataset.square), 'a6');
          await page.keyboard.press('Enter');
          // Enter plays it once the game's own frame shows it as chosen, which can be a moment after the shell offers Confirm.
          await game.locator('[data-square="a6"][aria-pressed="true"]').waitFor();
          await page.keyboard.press('Enter');
        } else {
          const home = await middle(game, 'a1');
          // The window gets shorter while the rook is in the air, as when a phone's address bar comes back. The drag goes on.
          const { width, height } = page.viewportSize()!;
          await drag(page, by === 'finger', home, home, async () => {
            const before = await game.evaluate(() => innerHeight);
            await page.setViewportSize({ width, height: height - 40 });
            await game.waitForFunction((h) => innerHeight < h, before);
            await page.waitForTimeout(100);
            assert.equal(await game.locator('.mirror[data-holding]').count(), 1, `${by}: still in the hand`);
            const to = await middle(game, 'a6');
            return { x: to.x, y: to.y + below };
          });
        }
        await waitSeq(page, 1);
        await waitYourTurn(page);
        await game.locator('[data-square="a6"][aria-label="a6, white rook"]').waitFor();
        if (by !== 'keyboard') {
          const there = await middle(game, 'a6');
          await drag(page, by === 'finger', there, { x: there.x + cell, y: there.y + cell * 2 + below });
          await page.waitForTimeout(300);
          assert.equal((await moved()).length, 1, `${by}: nothing is played on a square it cannot reach`);
        }

        // The draughtsman jumps, and has two ways to go on.
        if (by === 'keyboard') {
          await square(game, 'c3').focus();
          await page.keyboard.press('Enter');
          await game.locator('[data-square="e5"][aria-label*="move here"]').waitFor();
          await square(game, 'e5').focus();
          await page.keyboard.press('Enter');
        } else {
          await tap('c3');
          await game.locator('[data-square="e5"][aria-label*="move here"]').waitFor();
          await shot(page, `${by}-held`);
          await tap('e5');
        }
        await game.locator('[data-square="e5"][aria-label="e5, white man"]').waitFor();
        assert.deepEqual([await lit('c7'), await lit('g3'), await lit('b4'), await label(game, 'd4')], [true, true, false, 'd4, empty'], `${by}: half way`);
        await page.waitForTimeout(300);
        await shot(page, `${by}-half`);
        await tap('g3');
        await confirmMove(page);
        await waitSeq(page, 2);

        // The pawn reaches the far side, and is asked what it becomes.
        if (by === 'mouse') {
          const pawn = await middle(game, 'g7');
          await drag(page, false, pawn, { x: pawn.x, y: pawn.y - cell });
        } else {
          await tap('g7');
          await tap('g8');
        }
        await game.getByRole('button', { name: 'Becomes a knight' }).waitFor();
        await page.waitForTimeout(300);
        await shot(page, `${by}-choice`);
        assert.equal(await label(game, 'g8'), 'g8, white pawn');
        await game.getByRole('button', { name: 'Becomes a knight' }).click();
        await confirmMove(page);
        await waitSeq(page, 3);
        assert.equal(await label(game, 'g8'), 'g8, white knight');
        assert.deepEqual(await moved(), [['a1 a6', 1], ['c3 e5 g3', 2], ['g7 g8', 0]]);
        await page.waitForTimeout(900);
        await shot(page, `${by}-end`);
        if (by === 'keyboard') assert.equal(await pictures(), 0, 'High contrast fetches no picture of a man');
        assert.deepEqual(errors, []);
        await ctx.close();
      }

      // Black sits at the other side, and White is a bot that uses the shared search.
      const page = await (await b.newContext({ viewport: { width: 1200, height: 800 } })).newPage();
      const { game } = await open(page, stack, linkToken, 2, [0]);
      const [own, far] = [await middle(game, 'c8'), await middle(game, 'd6')];
      assert.ok(own.y > far.y && own.x > far.x, 'Black sees its own side nearest');
      await page.waitForTimeout(600);
      await shot(page, 'black');
    } finally {
      await b.close();
    }
  });
});
