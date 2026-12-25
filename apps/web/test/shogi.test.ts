// Shogi in a browser: one short game holding every kind of move, made by finger, mouse and keyboard. The first player takes, promotes, drops a bishop
// and drops a gold for mate. BGC_EVERY=drag, tap or keyboard plays it that way at every size; the check plays three ways that between them cover each
// renderer and theme, and both kinds of piece.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { join as at } from 'node:path';
import type { Frame, Page } from 'playwright-core';
import { api, browser, confirmMove, createTable, join, push, root, Seat, waitSeq, waitYourTurn, withStack } from '../../../checks/lib.ts';

const FIRST = ['7g7f', '8h2b+', 'bishop*3b', '3b4a+', 'gold*5b'];
const SECOND = [
  { kind: 'move', from: '3c', to: '3d' }, { kind: 'move', from: '3a', to: '2b' }, { kind: 'move', from: '6a', to: '7b' }, { kind: 'move', from: '5a', to: '6a' },
];
const WRITTEN = 'P-7f P-3d Bx2b+ Sx2b B*3b G-7b Bx4a+ K-6a G*5b';

const PHONE = { viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true, deviceScaleFactor: 2 };
const SIDEWAYS = { ...PHONE, viewport: { width: 844, height: 390 } };
const WIDE = { viewport: { width: 1440, height: 900 } };
type Way = { signs: string; by: 'drag' | 'tap' | 'keyboard'; size: object; name: string; tier: 'Ultra' | 'Compatibility'; theme: object };
const THEMES = { dark: { colorScheme: 'dark' }, light: { colorScheme: 'light' }, contrast: { contrast: 'more', colorScheme: 'light' }, 'dark contrast': { contrast: 'more', colorScheme: 'dark' } } as const;
const way = (by: Way['by'], name: 'phone' | 'sideways' | 'wide', tier: Way['tier'], theme: keyof typeof THEMES) => ({ signs: by === 'tap' ? 'simple' : 'characters', by, name: `${by}, ${name}, ${tier}, ${theme}`, size: { phone: PHONE, sideways: SIDEWAYS, wide: WIDE }[name], tier, theme: THEMES[theme] });
const WAYS = (process.env.BGC_EVERY
  ? (['drag', 'tap', 'keyboard'] as const).flatMap((by, i) => by !== process.env.BGC_EVERY ? [] : (['phone', 'sideways', 'wide'] as const).flatMap((size, j) => (['Ultra', 'Compatibility'] as const).map((tier, k) => way(by, size, tier, (['dark', 'light', 'contrast', 'dark contrast'] as const)[(i + j + k * 2) % 4]))))
  : [way('drag', 'phone', 'Compatibility', 'dark'), way('tap', 'sideways', 'Ultra', 'light'), way('keyboard', 'wide', 'Ultra', 'contrast')]).filter((w) => !process.env.BGC_ONLY || w.name === process.env.BGC_ONLY);

/** A square, or a kind in hand. */
const square = (game: Frame, name: string) => game.locator(name.length > 2 ? `[data-hand="${name}"]` : `[data-square="${name}"]`);

/** How far below a small piece's middle the finger that holds it is, in CSS px: half the piece as it is drawn in the hand, and a gap. */
const below = (piece: number) => piece * 0.725 + 34;

async function drag(page: Page, touch: boolean, game: Frame, from: string, to: string) {
  const [a, b] = await Promise.all([from, to].map(async (name) => (await square(game, name).boundingBox())!));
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
  // The man rides so far above the finger that two squares on may be only a few pixels of finger, which alone would be a tap.
  await send('touchMove', { x: start.x + 24, y: start.y + 24 });
  for (let i = 1; i <= 12; i++) await send('touchMove', { x: start.x + ((end.x - start.x) * i) / 12, y: start.y + ((end.y - start.y) * i) / 12 });
  await page.waitForTimeout(200);
  await send('touchEnd');
}

test('a whole game of Shogi is played by dragging, tapping and keyboard', { timeout: 120_000 + WAYS.length * 60_000 }, async () => {
  await withStack(async (stack) => {
    const { linkToken } = await push(stack, at(root, 'packages/games/shogi'));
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
        for (const [i, m] of FIRST.entries()) {
          const [from, to] = m.includes('*') ? m.split('*') : [m.slice(0, 2), m.slice(2, 4)];
          const turns = m.endsWith('+');
          if (by === 'drag') await drag(page, 'hasTouch' in size, game, from, to);
          else {
            await press(from.length > 2 ? `[data-hand="${from}"]` : `[data-square="${from}"]`);
            await game.locator(`[data-square="${to}"][aria-label*="${from.length > 2 ? 'drop it here' : turns ? 'take it' : 'move here'}"]`).waitFor();
            if (i === 2) await shot('drop');
            await press(`[data-square="${to}"]`);
          }
          if (turns) {
            await game.getByRole('button', { name: 'Promote to horse' }).waitFor();
            if (i === 1) await shot('promotion');
            await press('[data-item="choice:promote"]');
            await game.locator('[data-item="choice:promote"][aria-pressed="true"]').waitFor();
          }
          if (by !== 'drag' || turns) await confirmMove(page);
          await waitSeq(page, ++seq).catch((e) => { throw new Error(`${name}, ${m}: ${e.message}`); });
          if (!SECOND[i]) break;
          await alex.frameAtLeast(seq);
          alex.send({ t: 'move', clientMoveId: crypto.randomUUID(), move: SECOND[i] });
          await waitSeq(page, ++seq);
          await waitYourTurn(page);
        }
        const { log } = (await api(stack, 'GET', `/api/v1/tables/${tableId}/log`)).body as { log: { events: { type: string; text?: string; how?: string }[] }[] };
        const events = log.flatMap((e) => e.events);
        assert.equal(events.flatMap((e) => (e.text ? [e.text] : [])).join(' '), WRITTEN, name);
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
