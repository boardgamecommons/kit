// Two people at a Hex table on a phone, on a site that has seat colours of its own: the panels and the board show each player the same,
// and a rematch the other player opens is told once.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { join as path } from 'node:path';
import { Seat, api, browser, createTable, join as sit, openDrawer, push, root, withStack } from '../../../checks/lib.ts';
import { readableOn } from '../src/seat-colours.ts';

test('the panels show the players in the board’s colours, and the rematch notice waits behind the result unseen', { timeout: 120_000 }, async () => {
  await withStack(async (stack) => {
    const { linkToken } = await push(stack, path(root, 'packages/games/hex'));
    const { tableId, joinUrl } = await createTable(stack, linkToken, 2);
    const b = await browser();
    try {
      const page = await b.newPage({ viewport: { width: 412, height: 915 }, isMobile: true, hasTouch: true });
      await page.goto(joinUrl);
      await page.addStyleTag({ content: 'html, html.immersive { --bgc-seat-0: #2fbf71; --bgc-seat-1: #e3b341; }' });
      await page.locator('input[name=nickname]').fill('Maya');
      await page.locator('[data-testid=join]').click();
      await page.locator('[data-testid=waiting-lobby]').waitFor();
      const { token } = await sit(stack, tableId, 'Alex');
      const board = page.frameLocator('iframe').locator('.figure');
      await board.nth(1).waitFor();
      const onBoard = await board.evaluateAll((e) => Object.fromEntries(e.map((x) => [(x as HTMLElement).dataset.seat, (x as HTMLElement).style.getPropertyValue('--tone')])));
      assert.notEqual(onBoard.s0, onBoard.s1);
      const marks = (row: string) => page.locator(`${row} .shape`).evaluateAll((e) => e.map((x) => `#${getComputedStyle(x).color.match(/\d+/g)!.slice(0, 3).map((n) => Number(n).toString(16).padStart(2, '0')).join('')}`));
      await openDrawer(page);
      assert.deepEqual(await marks('[data-testid=seat]'), [onBoard.s0, onBoard.s1]);
      if (process.env.SHOTS) await page.screenshot({ path: `${process.env.SHOTS}/hex-drawer.png` });
      // In High Contrast the Kit's own colours win, here as on the board.
      await page.evaluate(() => (document.documentElement.dataset.contrast = 'more'));
      assert.ok((await marks('[data-testid=seat]')).every((c) => !Object.values(onBoard).includes(c)));
      await page.evaluate(() => delete document.documentElement.dataset.contrast);
      await page.keyboard.press('Escape');

      const mine = await page.evaluate(() => (window as any).__bgcToken as string);
      const seats = [new Seat(stack, tableId, mine), new Seat(stack, tableId, token)];
      let frames = await Promise.all(seats.map((s) => s.connect()));
      for (let i = 0; !frames[0].outcome; i++) {
        assert.ok(i < 200, 'the match ended');
        const mover = frames.findIndex((f) => f.activeSeats.includes(f.seat!));
        seats[mover].send({ t: 'move', move: frames[mover].legalMoves[0], clientMoveId: `m${i}` });
        frames = await Promise.all(seats.map((s) => s.frameAtLeast(frames[0].seq + 1)));
      }
      for (const s of seats) s.close();
      const result = page.locator('[data-testid=post-game-summary]');
      await result.waitFor();
      assert.deepEqual((await marks('[data-testid^=standing-s]')).sort(), Object.values(onBoard).sort());
      await api(stack, 'POST', `/api/v1/tables/${tableId}/rematch`, { token, swap: true });
      await page.locator('[data-testid=summary-seats]').waitFor();
      const notice = page.locator('[data-testid=rematch-banner]');
      await notice.waitFor({ state: 'attached' });
      if (process.env.SHOTS) await page.screenshot({ path: `${process.env.SHOTS}/hex-result.png` });
      assert.equal(await notice.isVisible(), false, 'the result says it, so nothing shows through behind');
      await page.locator('[data-testid=summary-close]').click();
      await notice.waitFor();
    } finally {
      await b.close();
    }
  });
});

test('a colour that would be lost on the panels is lightened or darkened until it shows', () => {
  assert.equal(readableOn(true, '#4893ea'), '#4893ea', 'one that shows already is left alone');
  for (const dark of [true, false])
    for (const colour of ['#000000', '#3b4048', '#d9d2c2', '#ffffff', '#4a3a31']) {
      const c = readableOn(dark, colour);
      const [r, g, b] = [1, 3, 5].map((i) => parseInt(c.slice(i, i + 2), 16) / 255).map((v) => (v <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4));
      const l = 0.2126 * r + 0.7152 * g + 0.0722 * b;
      const panel = dark ? 0.0145 : 0.9; // the table's own panel, and paper
      assert.ok((Math.max(l, panel) + 0.05) / (Math.min(l, panel) + 0.05) >= 4.5, `${colour} becomes ${c}`);
    }
});
