// Chess in a browser: one short game holding every kind of move, made by finger, mouse and keyboard. White takes in passing, promotes, offers a
// draw, castles and mates. BGC_EVERY=drag, tap or keyboard plays it that way at every size; the check plays three ways that between them cover each renderer and theme.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { join as at } from 'node:path';
import type { Frame, Page } from 'playwright-core';
import { api, browser, confirmMove, createTable, join, push, root, Seat, waitSeq, waitYourTurn, withStack } from '../../../checks/lib.ts';

const WHITE = ['e2e4', 'e4e5', 'e5d6', 'd6c7', 'c7b8', 'f1c4', 'g1f3', 'e1g1', 'f3g5', 'd1f3', 'f3f7'];
const BLACK = ['a7a6', 'd7d5', 'a6a5', 'a5a4', 'a8b8', 'h7h6', 'e7e5', 'a4a3', 'a3b2', 'h6h5'];
const WRITTEN = 'e4 a6 e5 d5 exd6 a5 dxc7 a4 cxb8=Q Rxb8 Bc4 h6 Nf3 e5 O-O a3 Ng5 axb2 Qf3 h5 Qxf7#';

const PHONE = { viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true, deviceScaleFactor: 2 };
const SIDEWAYS = { ...PHONE, viewport: { width: 844, height: 390 } };
const WIDE = { viewport: { width: 1440, height: 900 } };
type Way = { by: 'drag' | 'tap' | 'keyboard'; size: object; name: string; tier: 'Ultra' | 'Compatibility'; theme: object };
const THEMES = { dark: { colorScheme: 'dark' }, light: { colorScheme: 'light' }, contrast: { contrast: 'more', colorScheme: 'light' }, 'dark contrast': { contrast: 'more', colorScheme: 'dark' } } as const;
const way = (by: Way['by'], name: 'phone' | 'sideways' | 'wide', tier: Way['tier'], theme: keyof typeof THEMES) => ({ by, name: `${by}, ${name}, ${tier}, ${theme}`, size: { phone: PHONE, sideways: SIDEWAYS, wide: WIDE }[name], tier, theme: THEMES[theme] });
const WAYS = (process.env.BGC_EVERY
  ? (['drag', 'tap', 'keyboard'] as const).flatMap((by, i) => by !== process.env.BGC_EVERY ? [] : (['phone', 'sideways', 'wide'] as const).flatMap((size, j) => (['Ultra', 'Compatibility'] as const).map((tier, k) => way(by, size, tier, (['dark', 'light', 'contrast', 'dark contrast'] as const)[(i + j + k * 2) % 4]))))
  : [way('drag', 'phone', 'Compatibility', 'dark'), way('tap', 'sideways', 'Ultra', 'light'), way('keyboard', 'wide', 'Ultra', 'contrast')]).filter((w) => !process.env.BGC_ONLY || w.name === process.env.BGC_ONLY);

const square = (game: Frame, name: string) => game.locator(`[data-square="${name}"]`);

async function drag(page: Page, touch: boolean, game: Frame, from: string, to: string) {
  const [a, b] = await Promise.all([from, to].map(async (name) => (await square(game, name).boundingBox())!));
  const start = { x: a.x + a.width / 2, y: a.y + a.height / 2 };
  // A finger holds a man from below, clear of it.
  const end = { x: b.x + b.width / 2, y: b.y + b.height / 2 + (touch ? 34 + a.width * 1.5 * 0.725 : 0) };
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
  // The man rides so far above the finger that two squares on may be only a few pixels of finger, which alone would be a tap.
  await send('touchMove', { x: start.x + 24, y: start.y + 24 });
  for (let i = 1; i <= 12; i++) await send('touchMove', { x: start.x + ((end.x - start.x) * i) / 12, y: start.y + ((end.y - start.y) * i) / 12 });
  await page.waitForTimeout(200);
  await send('touchEnd');
}

test('a whole game of Chess is played by dragging, tapping and keyboard', { timeout: 120_000 + WAYS.length * 60_000 }, async () => {
  await withStack(async (stack) => {
    const { linkToken } = await push(stack, at(root, 'packages/games/chess'));
    const b = await browser();
    try {
      for (const { by, size, name, tier, theme } of WAYS) {
        const { tableId, joinUrl } = await createTable(stack, linkToken, 2);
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
        for (const [i, m] of WHITE.entries()) {
          const [from, to] = [m.slice(0, 2), m.slice(2, 4)];
          if (i === 5) {
            await press('[data-item="tag:offer"]');
            await confirmMove(page);
            await waitSeq(page, ++seq);
          }
          if (by === 'drag') await drag(page, 'hasTouch' in size, game, from, to);
          else {
            await press(`[data-square="${from}"]`);
            await game.locator(`[data-square="${to}"][aria-label*="${/^(e5d6|d6c7|c7b8|f3f7)$/.test(m) ? 'take it' : 'move here'}"]`).waitFor();
            if (i === 7) await shot('castle');
            await press(`[data-square="${to}"]`);
          }
          if (i === 4) {
            await game.getByRole('button', { name: 'Becomes a queen' }).waitFor();
            await shot('promotion');
            await press('[data-item="choice:queen"]');
          }
          if (by !== 'drag' || i === 4) await confirmMove(page);
          await waitSeq(page, ++seq).catch((e) => { throw new Error(`${name}, ${m}: ${e.message}`); });
          if (!BLACK[i]) break;
          await alex.frameAtLeast(seq);
          if (i === 5) assert.ok(alex.latestFrame()!.legalMoves.some((l) => (l as { kind: string }).kind === 'accept'), 'the offer has reached the other player');
          alex.send({ t: 'move', clientMoveId: crypto.randomUUID(), move: { kind: 'move', from: BLACK[i].slice(0, 2), to: BLACK[i].slice(2, 4) } });
          await waitSeq(page, ++seq);
          await waitYourTurn(page);
        }
        const { log } = (await api(stack, 'GET', `/api/v1/tables/${tableId}/log`)).body as { log: { events: { type: string; san?: string; how?: string }[] }[] };
        const events = log.flatMap((e) => e.events);
        assert.equal(events.flatMap((e) => (e.san ? [e.san] : [])).join(' '), WRITTEN, name);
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
