// Chinese Chess in a browser: one short game, made by finger, mouse and keyboard. Red moves a horse, offers a draw, takes with a cannon twice and mates
// with two of them. BGC_EVERY=drag, tap or keyboard plays it that way at every size; the check plays three ways that between them cover each
// renderer and theme, and both kinds of piece.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { join as at } from 'node:path';
import type { Frame, Page } from 'playwright-core';
import { api, browser, confirmMove, createTable, join, push, root, Seat, waitSeq, waitYourTurn, withStack } from '../../../checks/lib.ts';

const RED = ['b1c3', 'h3e3', 'e3e7', 'b3b8', 'b8e8'];
const BLACK = ['b8b4', 'a7a6', 'h8b8', 'a10a7'];
const WRITTEN = 'H8+7 C2+4 C2=5 S1+1 C5+4 C8=2 C8+5 R1+3 C8=5';
const ends = (m: string) => /^([a-i]\d+)([a-i]\d+)$/.exec(m)!.slice(1);

const PHONE = { viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true, deviceScaleFactor: 2 };
const SIDEWAYS = { ...PHONE, viewport: { width: 844, height: 390 } };
const WIDE = { viewport: { width: 1440, height: 900 } };
type Way = { signs: string; by: 'drag' | 'tap' | 'keyboard'; size: object; name: string; tier: 'Ultra' | 'Compatibility'; theme: object };
const THEMES = { dark: { colorScheme: 'dark' }, light: { colorScheme: 'light' }, contrast: { contrast: 'more', colorScheme: 'light' }, 'dark contrast': { contrast: 'more', colorScheme: 'dark' } } as const;
const way = (by: Way['by'], name: 'phone' | 'sideways' | 'wide', tier: Way['tier'], theme: keyof typeof THEMES) => ({ signs: by === 'tap' ? 'simple' : 'characters', by, name: `${by}, ${name}, ${tier}, ${theme}`, size: { phone: PHONE, sideways: SIDEWAYS, wide: WIDE }[name], tier, theme: THEMES[theme] });
const WAYS = (process.env.BGC_EVERY
  ? (['drag', 'tap', 'keyboard'] as const).flatMap((by, i) => by !== process.env.BGC_EVERY ? [] : (['phone', 'sideways', 'wide'] as const).flatMap((size, j) => (['Ultra', 'Compatibility'] as const).map((tier, k) => way(by, size, tier, (['dark', 'light', 'contrast', 'dark contrast'] as const)[(i + j + k * 2) % 4]))))
  : [way('drag', 'phone', 'Compatibility', 'dark'), way('tap', 'sideways', 'Ultra', 'light'), way('keyboard', 'wide', 'Ultra', 'contrast')]).filter((w) => !process.env.BGC_ONLY || w.name === process.env.BGC_ONLY);

const point = (game: Frame, name: string) => game.locator(`[data-point="${name}"]`);

/** How far below a small piece's middle the finger that holds it is, in CSS px: half the piece as it is drawn in the hand, and a gap. */
const below = (piece: number) => piece * 0.725 + 34;

async function drag(page: Page, touch: boolean, game: Frame, from: string, to: string) {
  const [a, b] = await Promise.all([from, to].map(async (name) => (await point(game, name).boundingBox())!));
  const start = { x: a.x + a.width / 2, y: a.y + a.height / 2 };
  // A finger holds a man from below, clear of it.
  const end = { x: b.x + b.width / 2, y: b.y + b.height / 2 + (touch ? below(b.height) : 0) };
  if (!touch) {
    await page.mouse.move(start.x, start.y);
    await page.mouse.down();
    await page.mouse.move(end.x, end.y, { steps: 12 });
    await page.waitForTimeout(200);
    return page.mouse.up();
  }
  const cdp = await page.context().newCDPSession(page);
  const send = (type: 'touchStart' | 'touchMove' | 'touchEnd', p?: { x: number; y: number }) => cdp.send('Input.dispatchTouchEvent', { type, touchPoints: p ? [p] : [] });
  await send('touchStart', start);
  // The man rides so far above the finger that two points on may be only a few pixels of finger, which alone would be a tap.
  await send('touchMove', { x: start.x + 24, y: start.y + 24 });
  for (let i = 1; i <= 12; i++) await send('touchMove', { x: start.x + ((end.x - start.x) * i) / 12, y: start.y + ((end.y - start.y) * i) / 12 });
  await page.waitForTimeout(200);
  await send('touchEnd');
}

test('a whole game of Chinese Chess is played by dragging, tapping and keyboard', { timeout: 120_000 + WAYS.length * 60_000 }, async () => {
  await withStack(async (stack) => {
    const { linkToken } = await push(stack, at(root, 'packages/games/xiangqi'));
    const b = await browser();
    try {
      for (const { signs, by, size, name, tier, theme } of WAYS) {
        const { tableId, joinUrl } = await createTable(stack, linkToken, 2, [], { options: { signs } });
        const context = await b.newContext({ ...size, ...theme });
        const page = await context.newPage();
        page.setDefaultTimeout(12_000);
        const errors: string[] = [];
        page.on('pageerror', (e) => errors.push(String(e)));
        page.on('console', (m) => m.type() === 'error' && errors.push(m.text()));
        await page.addInitScript((graphics) => origin !== 'null' && localStorage.setItem('bgc:settings', JSON.stringify({ graphics })), tier.toLowerCase());
        await page.goto(joinUrl);
        await page.locator('input[name=nickname]').fill('Priya');
        await page.locator('[data-testid=join]').click();
        const alex = new Seat(stack, tableId, (await join(stack, tableId, 'Alex')).token);
        await alex.connect();
        await waitYourTurn(page);
        const game = page.frames().find((f) => f !== page.mainFrame())!;
        await game.locator('.mirror').waitFor();
        await game.locator(tier === 'Ultra' ? '.stage[data-renderer=pixi] .stage-canvas canvas' : '.stage[data-renderer=compat]').first().waitFor();
        const shot = async (what: string) => process.env.SHOTS && (await page.waitForTimeout(900), await page.screenshot({ path: `${process.env.SHOTS}/${name.replaceAll(', ', '-').replaceAll(' ', '-')}-${what}.png` }));
        await shot('start');

        const press = async (item: string) => {
          const target = game.locator(item);
          if (by === 'keyboard') return target.focus().then(() => page.keyboard.press('Enter'));
          return 'hasTouch' in size ? target.tap() : target.click();
        };
        let seq = 0;
        for (const [i, m] of RED.entries()) {
          const [from, to] = ends(m);
          if (i === 2) {
            await press('[data-item="tag:offer"]');
            await confirmMove(page);
            await waitSeq(page, ++seq);
          }
          if (by === 'drag') await drag(page, 'hasTouch' in size, game, from, to);
          else {
            await press(`[data-point="${from}"]`);
            await game.locator(`[data-point="${to}"][aria-label*="${i === 2 || i === 3 ? 'take it' : 'move here'}"]`).waitFor();
            if (i === 2) await shot('cannon');
            await press(`[data-point="${to}"]`);
            await confirmMove(page);
          }
          await waitSeq(page, ++seq).catch((e) => { throw new Error(`${name}, ${m}: ${e.message}`); });
          if (!BLACK[i]) break;
          await alex.frameAtLeast(seq);
          alex.send({ t: 'move', clientMoveId: crypto.randomUUID(), move: { kind: 'move', from: ends(BLACK[i])[0], to: ends(BLACK[i])[1] } });
          await waitSeq(page, ++seq);
          await waitYourTurn(page);
        }
        const { log } = (await api(stack, 'GET', `/api/v1/tables/${tableId}/log`)).body as { log: { events: { type: string; written?: string; how?: string }[] }[] };
        const events = log.flatMap((e) => e.events);
        assert.equal(events.flatMap((e) => (e.written ? [e.written] : [])).join(' '), WRITTEN, name);
        assert.equal(events.at(-1)!.how, 'checkmate');
        await shot('mate');
        assert.deepEqual(errors, [], name);
        alex.close();
        await context.close();
      }
    } finally {
      await b.close();
    }
  });
});
