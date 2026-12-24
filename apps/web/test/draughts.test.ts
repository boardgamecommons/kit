// Draughts in a browser, against a player whose moves are known: men dragged, tapped and moved by keyboard, chains made stop by stop and
// all at once, a king crowned, and a move refused, for both sets of rules, at three sizes and on both renderers.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { join as path } from 'node:path';
import type { Frame, Page } from 'playwright-core';
import { api, browser, confirmMove, createTable, join, push, root, Seat, waitSeq, waitYourTurn, withStack, type Stack } from '../../../checks/lib.ts';

const shot = (page: Page, name: string) => process.env.SHOTS && page.screenshot({ path: `${process.env.SHOTS}/${name}.png` });
type How = 'finger' | 'mouse' | 'keyboard';
interface Way { by: How; name: string; rules: 'english' | 'international'; graphics?: string; context: object }
const PHONE = { hasTouch: true, isMobile: true, deviceScaleFactor: 2 };
const WAYS: Way[] = [
  { by: 'finger', name: 'phone', rules: 'english', graphics: 'low', context: { ...PHONE, viewport: { width: 390, height: 844 } } },
  { by: 'mouse', name: 'wide', rules: 'english', graphics: 'ultra', context: { viewport: { width: 1440, height: 900 } } },
  { by: 'keyboard', name: 'contrast', rules: 'english', context: { viewport: { width: 844, height: 390 }, contrast: 'more', colorScheme: 'light' } },
  { by: 'finger', name: 'phone-international', rules: 'international', graphics: 'compatibility', context: { ...PHONE, viewport: { width: 390, height: 844 }, colorScheme: 'dark' } },
  { by: 'mouse', name: 'wide-international', rules: 'international', graphics: 'compatibility', context: { viewport: { width: 1440, height: 900 }, colorScheme: 'dark' } },
];
// Yours, then theirs. A list of squares is dragged from the first to the last; `tap` goes stop by stop.
const GAMES: Record<Way['rules'], { you: number[]; tap?: true; they?: number[] }[]> = {
  english: [
    { you: [9, 14], they: [22, 17] }, { you: [11, 16], tap: true, they: [23, 19] }, { you: [16, 23], they: [27, 18, 9] }, { you: [6, 13, 22], tap: true, they: [25, 18] },
    { you: [5, 9], they: [24, 19] }, { you: [1, 5], tap: true, they: [31, 27] }, { you: [10, 15], they: [18, 11] }, { you: [8, 15, 24, 31], they: [28, 24] }, { you: [31, 22], tap: true },
  ],
  international: [
    { you: [32, 28], they: [19, 23] }, { you: [28, 19], they: [14, 23] }, { you: [34, 30], tap: true, they: [23, 28] }, { you: [33, 22], they: [18, 27] }, { you: [31, 22], tap: true, they: [17, 28] },
  ],
};

async function play(stack: Stack, page: Page, linkToken: string, { by, name, rules, graphics }: Way): Promise<void> {
  const errors: string[] = [];
  page.on('pageerror', (e) => errors.push(String(e)));
  page.on('console', (m) => m.type() === 'error' && errors.push(m.text()));
  const { tableId, joinUrl } = await createTable(stack, linkToken, 2, [], { options: { rules } });
  await page.goto(joinUrl);
  await page.locator('input[name=nickname]').fill('Priya');
  await page.locator('[data-testid=join]').click();
  await page.locator('[data-testid=seat-view]').waitFor();
  const rival = new Seat(stack, tableId, (await join(stack, tableId, 'Alex')).token);
  await rival.connect();
  await waitYourTurn(page);
  page.setDefaultTimeout(20_000);
  const game: Frame = page.frames().find((f) => f !== page.mainFrame())!;
  await game.locator('.mirror').waitFor();
  if (graphics) await game.evaluate((g) => dispatchEvent(new CustomEvent('bgc:settings', { detail: { graphics: g } })), graphics);
  const square = (n: number) => game.locator(`[data-square="${n}"]`);
  const label = (n: number) => square(n).getAttribute('aria-label');
  /** Where there is one way to go on, the man goes on by itself. */
  const there = async (you: number[]) => /^\d+, (black|white) (man|king)/.test((await label(you[you.length - 1]))!);
  const middle = async (n: number) => {
    const box = (await square(n).boundingBox())!;
    return { x: box.x + box.width / 2, y: box.y + box.height / 2, w: box.width };
  };
  await page.waitForTimeout(1200);
  await shot(page, `${name}-start`);

  // A refusal is in the rules' own words.
  const stuck = rules === 'english' ? 1 : 50;
  if (by === 'keyboard') await square(stuck).focus().then(() => page.keyboard.press('Enter'));
  else await square(stuck)[by === 'finger' ? 'tap' : 'click']();
  await page.locator('[data-testid=message]').filter({ hasText: 'nowhere to go' }).waitFor();

  const finger = by === 'finger' ? await page.context().newCDPSession(page) : null;
  /** The man rises and finds its place as the table is drawn, so on a slow machine it takes frames, not a set time. */
  const arrived = async (to: number) => {
    await game.locator(`[data-square="${to}"]:is([aria-label*="move here"], [aria-label*=", take"])`).waitFor();
    await game.evaluate(async () => { for (let n = 0; n < 12; n++) await new Promise((next) => requestAnimationFrame(next)); });
    await page.waitForTimeout(250);
  };
  const drag = async (from: number, to: number, held?: string) => {
    const [a, z] = [await middle(from), await middle(to)];
    if (!finger) {
      await page.mouse.move(a.x, a.y);
      await page.mouse.down();
      await page.mouse.move(z.x, z.y, { steps: 12 });
      await arrived(to);
      if (held) await shot(page, held);
      return page.mouse.up();
    }
    // A finger holds a small man from below, clear of it.
    const end = { x: z.x, y: z.y + 34 + a.w * 0.725 };
    const send = (type: 'touchStart' | 'touchMove' | 'touchEnd', p?: { x: number; y: number }) => finger.send('Input.dispatchTouchEvent', { type, touchPoints: p ? [{ x: p.x, y: p.y }] : [] });
    await send('touchStart', a);
    for (let i = 1; i <= 12; i++) await send('touchMove', { x: a.x + ((end.x - a.x) * i) / 12, y: a.y + ((end.y - a.y) * i) / 12 });
    await arrived(to);
    if (held) await shot(page, held);
    await send('touchEnd');
  };

  let seq = 0;
  for (const [k, turn] of GAMES[rules].entries()) {
    const { you, they, tap } = turn;
    await waitYourTurn(page);
    await game.locator(`[data-square="${you[0]}"][aria-label*="${you.length > 2 || Math.abs(you[0] - you[1]) > 6 ? 'has to take' : 'can move'}"]`).waitFor();
    // Somebody else's chain is shown jump by jump, and is over before this goes on.
    if (they) await page.waitForTimeout(500);
    if (by === 'keyboard') {
      for (const [n, at] of you.entries()) {
        if (n && (await there(you))) break;
        await square(at).focus();
        await page.keyboard.press('Enter');
        await game.locator(`[data-square="${at}"][aria-pressed=true]`).waitFor();
      }
      await shot(page, `${name}-${k}`);
      await page.locator('[data-testid=confirm-move]:enabled').waitFor();
      await page.keyboard.press('Enter');
    } else if (tap) {
      for (const [n, at] of you.entries()) {
        if (n && (await there(you))) break;
        await square(at)[by === 'finger' ? 'tap' : 'click']();
        await game.locator(`[data-square="${at}"][aria-pressed=true]`).waitFor();
        await page.waitForTimeout(400);
        await shot(page, `${name}-${k}-${n}`);
      }
      await confirmMove(page);
    } else await drag(you[0], you[you.length - 1], `${name}-${k}-held`);
    await waitSeq(page, ++seq);
    if (!they) break;
    await rival.frameAtLeast(seq);
    rival.send({ t: 'move', move: { path: they }, clientMoveId: `a${k}` });
    await waitSeq(page, ++seq);
    if (they.length > 2 && by !== 'keyboard') {
      await page.waitForTimeout(250);
      await shot(page, `${name}-${k}-chain`);
      await page.waitForTimeout(700);
    }
  }
  const last = GAMES[rules].at(-1)!;
  if (rules === 'english') assert.equal(await label(last.you.at(-1)!), '22, black king');
  await page.waitForTimeout(900);
  await shot(page, `${name}-end`);
  const { log } = (await api(stack, 'GET', `/api/v1/tables/${tableId}/log`)).body;
  assert.deepEqual(log.map((e: any) => e.events[0].path), GAMES[rules].flatMap(({ you, they }) => (they ? [you, they] : [you])));
  assert.deepEqual(errors, []);
  rival.close();
}

test('Draughts is played by finger, mouse and keyboard, by both sets of rules', { timeout: 240_000 }, async () => {
  await withStack(async (stack) => {
    const { linkToken } = await push(stack, path(root, 'packages/games/draughts'));
    const b = await browser();
    try {
      await Promise.all(WAYS.map(async (way) => {
        const context = await b.newContext(way.context);
        await play(stack, await context.newPage(), linkToken, way).catch((e: Error) => {
          throw new Error(`${way.name}: ${e.message}`, { cause: e });
        });
        await context.close();
      }));
    } finally {
      await b.close();
    }
  });
});
