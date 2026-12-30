// Crokinole in a browser: a disc is flicked by dragging, by tapping and by keyboard, on every screen, renderer and theme it is made for. Then a
// last flick, whose result waits for the discs to lie still. One push serves all of it.
import { selectPart } from '../../../scripts/test-parts.ts';
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { join as path } from 'node:path';
import type { Browser, Page } from 'playwright-core';
import { api, browser, createTable, join, push, root, Seat, waitSeq, waitYourTurn, withStack, type Stack } from '../../../checks/lib.ts';

const part = selectPart(import.meta.filename);

const SCREENS = [
  { width: 390, height: 844, isMobile: true, hasTouch: true },
  { width: 844, height: 390, isMobile: true, hasTouch: true },
  { width: 1440, height: 900, isMobile: false, hasTouch: false },
];
const THEMES = { dark: { colorScheme: 'dark', contrast: 'no-preference' }, light: { colorScheme: 'light', contrast: 'no-preference' }, 'high contrast': { colorScheme: 'dark', contrast: 'more' } } as const;

const seqOf = async (page: Page) => Number(await page.locator('[data-testid=seat-view]').getAttribute('data-seq'));
/** Sits down, with bots or somebody else in the other seats, and waits for the turn. */
async function sit(page: Page, url: string, graphics: string) {
  await page.addInitScript((graphics) => { if (self.origin !== 'null') localStorage.setItem('bgc:settings', JSON.stringify({ text: 100, motion: '2x', graphics })); }, graphics);
  await page.goto(url);
  await page.locator('input[name=nickname]').fill('Priya');
  await page.locator('[data-testid=join]').click();
  await waitYourTurn(page);
  const game = page.frameLocator('iframe[data-testid=game-frame]');
  await game.locator('[data-testid=aim]').waitFor();
  return game;
}

test('a disc is flicked by dragging, tapping and keyboard on every screen, renderer and theme, and the result waits for the last one to stop', { timeout: 420_000 }, async () => {
  await withStack(async (stack) => {
    const { linkToken } = await push(stack, path(root, 'packages/games/crokinole'));
    const b = await browser();
    try {
      for (const screen of SCREENS.filter((s) => part(s.isMobile ? 'phone' : 'wide')))
        await Promise.all((['pixi', 'compat'] as const).map((renderer) => everyWay(stack, linkToken, b, screen, renderer)));
      if (part('wide')) await lastFlick(stack, linkToken, b);
    } finally {
      await b.close();
    }
  });
});

async function everyWay(stack: Stack, linkToken: string, b: Browser, screen: (typeof SCREENS)[number], renderer: 'pixi' | 'compat') {
  const where = `${screen.width}x${screen.height}, ${renderer}`;
  const ctx = await b.newContext({ viewport: { width: screen.width, height: screen.height }, isMobile: screen.isMobile, hasTouch: screen.hasTouch });
  const page = await ctx.newPage();
  const errors: string[] = [];
  page.on('pageerror', (e) => errors.push(e.message));
  const { tableId, joinUrl } = await createTable(stack, linkToken, 2, [1]);
  const game = await sit(page, joinUrl, renderer === 'pixi' ? 'low' : 'compatibility');
  await game.locator(`.stage[data-renderer=${renderer}]`).waitFor();

  const last = async () => (await api(stack, 'GET', `/api/v1/tables/${tableId}/log`)).body.log.findLast((e: { seat: string }) => e.seat === 's0')?.events.find((e: { type: string }) => e.type === 'flicked');
  const middle = async (what: string) => {
    const box = (await game.locator(what).boundingBox())!;
    return [box.x + box.width / 2, box.y + box.height / 2] as const;
  };
  const press = async (x: number, y: number) => (screen.hasTouch ? page.touchscreen.tap(x, y) : page.mouse.click(x, y));
  const slider = (name: string) => game.getByRole('slider', { name, exact: true });
  const at = async (name: string) => Number(await slider(name).getAttribute('aria-valuenow'));

  const ways: Record<string, () => Promise<void>> = {
    async dragging() {
      // Away from the disc, for a pull may start anywhere, then a little to the left, so the disc goes right.
      const box = (await game.locator('.aim-surface').boundingBox())!;
      const [x, y] = [box.x + box.width * 0.5, box.y + box.height * 0.3];
      await page.mouse.move(x, y);
      await page.mouse.down();
      await page.mouse.move(x - 4, y + 40, { steps: 4 });
      await page.mouse.move(x - 12, y + 110, { steps: 6 });
      await game.locator('[data-testid=guide]').waitFor();
      await page.mouse.up();
    },
    async tapping() {
      await press(...(await middle('[data-slider="Strength"]')));
      await game.locator('[data-slider="Strength"][aria-valuenow="50"]').waitFor();
      const box = (await game.locator('.aim-surface').boundingBox())!;
      const [x, y] = await middle('[data-item="hole"]');
      const r = Math.min(box.width, box.height) / 2;
      await press(x + r * 0.12, y);
      await game.locator('[data-slider="Aim"]:not([aria-valuenow="0"])').waitFor();
      await press(...(await middle('[data-item^="disc:"][aria-label="Flick your disc"]')));
    },
    async 'the keyboard'() {
      await slider('Place on your line').focus();
      const from = await at('Place on your line');
      await page.keyboard.press('ArrowRight');
      assert.ok((await at('Place on your line')) > from, `${where}: moved along the line`);
      await slider('Aim').focus();
      await page.keyboard.press('ArrowLeft');
      await page.keyboard.press('ArrowLeft');
      assert.match((await slider('Aim').getAttribute('aria-valuetext'))!, /1° to the left: (over the hole, then )?(hits|runs|stops)/);
      await slider('Strength').focus();
      const power = await at('Strength');
      await page.keyboard.press('PageUp');
      assert.equal(await at('Strength'), power + 10);
      await page.keyboard.press('Enter');
    },
  };

  for (const [theme, media] of Object.entries(THEMES)) {
    await page.emulateMedia(media);
    for (const [way, flick] of Object.entries(ways)) {
      const seq = await seqOf(page);
      await flick();
      // The bot answers straight after.
      await waitSeq(page, seq + 1, seq + 2);
      const flicked = await last();
      assert.ok(flicked, `${where}, ${theme}, by ${way}`);
      // Aimed 4 degrees right or more, which no wobble undoes.
      if (way !== 'the keyboard') assert.ok(flicked.angle > 0, `${where}, ${theme}, by ${way}: it goes right, not ${flicked.angle}`);
      await waitSeq(page, seq + 2);
      await waitYourTurn(page);
      await game.locator('[data-testid=aim]').waitFor();
    }
  }
  assert.deepEqual(errors, [], where);
  await ctx.close();
}

/** The other seat plays from here, and this player only presses Enter, until the last flick of a short game. */
async function lastFlick(stack: Stack, linkToken: string, b: Browser) {
  const { tableId, joinUrl } = await createTable(stack, linkToken, 2, [], { options: { rounds: 2 } });
  const rival = new Seat(stack, tableId, (await join(stack, tableId, 'Sam')).token);
  const page = await (await b.newContext({ viewport: { width: 1280, height: 800 } })).newPage();
  await page.addInitScript(() => { if (self.origin !== 'null') localStorage['bgc:settings'] ??= JSON.stringify({ text: 100, motion: 'off' }); });
  await page.goto(joinUrl);
  await page.locator('input[name=nickname]').fill('Priya');
  await page.locator('[data-testid=join]').click();
  const game = page.frameLocator('iframe[data-testid=game-frame]');
  // The match starts once both have sat down.
  await page.locator('[data-testid=seat-view]').waitFor();
  try {
    await rival.connect();
    const summary = page.locator('[data-testid=summary-backdrop]');
    // The second player starts the second round, so the first player has its last flick.
    let clientMoveId = 0;
    const theirs = async (seq: number) => {
      const frame = await rival.frameAtLeast(seq);
      if (frame.legalMoves.length) rival.send({ t: 'move', move: frame.legalMoves[1] ?? frame.legalMoves[0], clientMoveId: `r${clientMoveId++}` });
      return frame.legalMoves.length > 0;
    };
    for (let seq = 0; seq < 47; seq++) {
      if (await theirs(seq)) await waitSeq(page, seq + 1);
      else {
        await game.getByRole('slider', { name: 'Strength', exact: true }).press('Enter');
        await waitSeq(page, seq + 1);
      }
    }
    assert.equal(await summary.count(), 0);
    // With things moving again, the last flick is there to be watched before anything covers the table.
    await page.evaluate(() => (localStorage['bgc:settings'] = JSON.stringify({ text: 100, motion: '1x' })));
    await page.reload();
    await waitSeq(page, 47);
    await game.locator('.stage canvas').first().waitFor();
    await page.waitForTimeout(500);
    assert.ok(await theirs(47), 'the rival has the last flick');
    await waitSeq(page, 48);
    const landed = Date.now();
    assert.equal(await summary.count(), 0, 'the result waits');
    await summary.waitFor();
    const waited = Date.now() - landed;
    assert.ok(waited > 1000 && waited < 14_000, `the result came after ${waited} ms`);
    await summary.getByText(/to \d over 2 rounds|points each in the match/).waitFor();
  } finally {
    rival.close();
  }
}

test('viewer and pacing changes reach the same Crokinole frame and socket at both widths', async () => {
  if (!part('wide')) return;
  await withStack(async stack => {
    const { linkToken } = await push(stack, path(root, 'packages/games/crokinole'));
    const b = await browser();
    try {
      for (const viewport of [{ width: 1280, height: 800 }, { width: 390, height: 844 }]) {
        const page = await b.newPage({ viewport });
        const { joinUrl } = await createTable(stack, linkToken, 2, [1]);
        let sockets = 0;
        page.on('websocket', () => sockets++);
        const game = await sit(page, joinUrl, 'low');
        await game.locator('.stage[data-renderer=pixi]').waitFor();
        const before = sockets;
        const board = await game.locator('html').elementHandle();
        await board!.evaluate(el => window.addEventListener('bgc:settings', e => {
          el.dataset.received = JSON.stringify((e as CustomEvent).detail);
        }));
        await page.locator('details.settings summary').click();
        const menu = page.locator('.settings-body');
        await menu.getByLabel('Viewer').selectOption('minimal');
        await game.locator('.stage[data-renderer=compat]').waitFor();
        await menu.getByLabel('Animation speed').selectOption('0.5x');
        await game.locator('html[data-received*="0.5"]').waitFor();
        await menu.getByLabel('Animation speed').selectOption('1.5x');
        await menu.getByLabel('Skip opponent replays').check();
        await menu.getByLabel('Colour vision').selectOption('deutan');
        await menu.getByRole('combobox', { name: 'Sound', exact: true }).selectOption('muted');
        await menu.getByLabel('Reduce motion').check();
        await game.locator('html[data-motion=off][data-muted=true]').waitFor();
        const received = JSON.parse((await board!.getAttribute('data-received'))!);
        assert.equal(received.animationSpeed, 1.5);
        assert.equal(received.skipOpponentReplays, true);
        assert.equal(received.colorBlind, 'deutan');
        assert.equal(received.sound, false);
        assert.equal(received.reducedMotion, true);
        assert.equal(received.viewerMode, 'minimal');
        await menu.getByLabel('Reduce motion').uncheck();
        await menu.getByLabel('Viewer').selectOption('tactile');
        await game.locator('.stage[data-renderer=pixi]').waitFor();
        assert.ok(await board!.evaluate(el => el.isConnected));
        assert.equal(sockets, before);
        assert.ok(await menu.evaluate(el => el.scrollWidth <= el.clientWidth + 1 && el.getBoundingClientRect().right <= innerWidth));
        await page.close();
      }
    } finally { await b.close(); }
  });
});
