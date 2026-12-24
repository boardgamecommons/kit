// Two people at one table see each other point, knock and wave, and see when the other has gone (boardgamecommons#170).
import assert from 'node:assert/strict';
import { test } from 'node:test';
import type { Page } from 'playwright-core';
import { GAMES, api, browser, createTable, join, openDrawer, push, root, withStack } from '../../../checks/lib.ts';

const shots = process.env.CAPTURE_SCREENSHOTS; // a folder to put pictures in
/** Bare table, as parts of the stage's width and height. */
const BARE = { hearts: [0.4, 0.62], hex: [0.55, 0.05], terraces: [0.1, 0.97], reversi: [0.12, 0.4], draughts: [0.1, 0.25] } as const;

const game = (page: Page) => page.frameLocator('iframe[data-testid=game-frame], iframe').first();
const canvas = (page: Page) => game(page).locator('canvas.hands');
/** The other players' hands on this page now, as `seat:pose`. */
const hands = (page: Page) => canvas(page).evaluate((el: HTMLElement) => el.dataset.hands ?? '');
/** Keeps every pose a page has shown: a wave is over in a moment. */
const watch = (page: Page) => canvas(page).evaluate((el: HTMLElement) => {
  const seen: string[] = ((el as any).seen = []);
  new MutationObserver(() => seen.push(el.dataset.hands ?? '')).observe(el, { attributeFilter: ['data-hands'] });
});
const forget = (page: Page) => canvas(page).evaluate((el: any) => void (el.seen.length = 0));
const seen = (page: Page): Promise<string[]> => canvas(page).evaluate((el: any) => el.seen);
const sees = async (page: Page, what: string) => {
  for (const end = Date.now() + 8000; Date.now() < end; await page.waitForTimeout(40)) if ((what === '' ? [await hands(page)] : await seen(page)).includes(what)) return;
  assert.fail(`wanted ${what || 'no hands'}, saw ${[...new Set(await seen(page))]}`);
};
const place = async (page: Page, [x, y]: readonly [number, number]) => {
  const box = (await game(page).locator('.stage').boundingBox())!;
  return [box.x + box.width * x, box.y + box.height * y] as const;
};

test('two people at each game see each other point, knock and wave, and see who has gone', async () => {
  await withStack(async (stack) => {
    const b = await browser();
    try {
      for (const name of GAMES) {
        const { linkToken } = await push(stack, `${root}/packages/games/${name}`);
        const seats = name === 'hearts' ? 4 : 2;
        const table = await createTable(stack, linkToken, seats, name === 'hearts' ? [2, 3] : []);
        const open = async (nickname: string) => {
          // The browser's own id goes with the seat, or nobody could block it.
          const { body: { token } } = await api(stack, 'POST', `/api/v1/tables/${table.tableId}/join`, { nickname, testerId: `browser-${nickname}` });
          const page = await (await b.newContext({ viewport: { width: 1280, height: 800 } })).newPage();
          await page.addInitScript(([id, seat, testerId]) => {
            // The game's own way to the shell, for a page that says what no honest one would.
            const post = MessagePort.prototype.postMessage;
            MessagePort.prototype.postMessage = function (this: MessagePort, ...args: any) {
              (window as any).toShell = this;
              return post.apply(this, args);
            };
            if (origin === 'null') return; // a game's frame, which has no storage
            localStorage.setItem('bgc:seats', JSON.stringify({ [id]: JSON.parse(seat) }));
            localStorage.setItem('bgc:testerId', testerId);
            // A hidden page, without needing the browser to hide one.
            let hidden = false;
            Object.defineProperty(document, 'hidden', { get: () => hidden });
            (window as any).hide = (on: boolean) => ((hidden = on), document.dispatchEvent(new Event('visibilitychange')));
          }, [table.tableId, JSON.stringify({ token, nickname, game: name }), `browser-${nickname}`]);
          return page;
        };
        const ana = await open('Ana');
        const ben = await open('Ben');
        const sent: any[] = [];
        ana.on('websocket', (ws) => ws.on('framesent', (f) => void sent.push(JSON.parse(String(f.payload)))));
        for (const page of [ana, ben]) await page.goto(table.joinUrl);
        for (const page of [ana, ben]) await game(page).locator('canvas.hands').waitFor();
        await watch(ben);

        const [x, y] = await place(ana, BARE[name]);
        await ana.mouse.move(x, y);
        await ana.mouse.down();
        await sees(ben, 's0:point');
        if (shots) await ben.screenshot({ path: `${shots}/${name}-point.png` });
        for (const dx of [40, -10, 40, -10, 40]) await ana.mouse.move(x + dx, y, { steps: 3 });
        await sees(ben, 's0:open');
        await game(ben).locator('[data-live-announcer=hands]', { hasText: 'Ana waved' }).waitFor({ state: 'attached' });
        const spoken = await game(ben).locator('[data-live-announcer=polite]').textContent();
        assert.doesNotMatch(spoken ?? '', /waved/, 'what the game says keeps its own place');
        await ana.mouse.up();
        await sees(ben, '');
        // The first tap on the table counts, even when it takes the focus from a button.
        await game(ana).locator('button:not([disabled])').first().focus();
        await ana.mouse.click(x, y);
        await sees(ben, 's0:fist');
        await sees(ben, '');
        assert.equal(await hands(ana), '', 'nobody sees a hand of their own come back');
        if (name !== 'hex') continue;

        // A muted player's hand never appears, and they aren't told.
        await openDrawer(ben);
        await ben.locator('[data-testid=person-s0]').click();
        await ben.locator('[data-testid=mute-player]').click();
        await ana.mouse.move(x, y);
        await forget(ben);
        await ana.mouse.down();
        await ben.waitForTimeout(800);
        assert.deepEqual(await seen(ben), []);
        await ben.locator('[data-testid=mute-player]').click();
        await ana.mouse.move(x + 30, y);
        await sees(ben, 's0:point');
        await ana.mouse.up();
        await sees(ben, '');

        // A game's page can send a hand and nothing else: the socket it goes out on carries moves and chat too.
        const say = (hand: unknown) => canvas(ana).evaluate((_, h) => (window as any).toShell.postMessage({ t: 'hand', hand: h }), hand);
        sent.length = 0;
        for (const hand of [{ t: 'chat', text: 'my cards', clientMessageId: 'x' }, { t: 'move', move: 0, clientMoveId: 'x' }, { t: 'abandon' }, { t: 'undo' }, { t: 'presence', status: 'away' }, { t: 'touch', at: { on: 'my cards are' } }, null, 'wave']) await say(hand);
        await say({ t: 'touch', at: { x: 0.1, y: 0.2 }, text: 'my cards' });
        await say({ t: 'touch', at: null });
        await ben.waitForTimeout(300);
        assert.deepEqual(sent, [{ t: 'touch', at: { x: 0.1, y: 0.2 } }, { t: 'touch', at: null }]);

        // A blocked player's hand stays hidden after a reload, before the host has said who is blocked.
        await ben.locator('[data-testid=block-player]').click();
        await ben.locator('[data-testid=block-player]', { hasText: 'Unblock' }).waitFor();
        const details = new RegExp(`/tables/${table.tableId}$`);
        await ben.route(details, async (route) => {
          const res = await route.fetch();
          const { blocked, ...rest } = await res.json();
          await route.fulfill({ response: res, json: rest });
        });
        const point = async () => {
          await ana.mouse.move(x, y);
          await ana.mouse.down();
          await ana.mouse.move(x + 30, y, { steps: 3 });
        };
        for (const known of [false, true]) {
          if (known) await ben.unroute(details);
          await ben.reload();
          await canvas(ben).waitFor();
          await watch(ben);
          await point();
          await ben.waitForTimeout(800);
          assert.deepEqual(await seen(ben), [], known ? 'blocked' : 'not known yet');
          await ana.mouse.up();
        }
        await openDrawer(ben);
        await ben.locator('[data-testid=person-s0]').click();
        await ben.locator('[data-testid=block-player]').click();
        await point();
        await sees(ben, 's0:point');

        // Turned off in another tab, the hand comes off the table here too, though the finger is still down.
        const share = async (on: boolean) => {
          const tab = await ana.context().newPage();
          await tab.goto(new URL('/', table.joinUrl).href);
          await tab.evaluate((shareTouch) => localStorage.setItem('bgc:settings', JSON.stringify({ ...JSON.parse(localStorage.getItem('bgc:settings') ?? '{}'), shareTouch })), on);
          await tab.close();
        };
        sent.length = 0;
        await share(false);
        for (const end = Date.now() + 1500; Date.now() < end && sent.at(-1)?.at !== null; ) await ana.waitForTimeout(40);
        assert.deepEqual(sent.at(-1), { t: 'touch', at: null });
        await sees(ben, '');
        sent.length = 0;
        await ana.mouse.move(x - 10, y, { steps: 3 });
        await ana.mouse.up();
        await ana.mouse.click(x, y);
        await ana.waitForTimeout(300);
        assert.deepEqual(sent, []);
        await share(true);
        await point();
        await sees(ben, 's0:point');
        await ana.mouse.up();
        await sees(ben, '');

        // Turned off, nothing leaves the page.
        const setting = ana.locator('[data-testid=setting-share-touch]');
        await ana.locator('details.settings summary').click();
        await setting.click();
        assert.equal(await setting.getAttribute('aria-checked'), 'false');
        if (shots) await ana.screenshot({ path: `${shots}/setting.png` });
        await ana.keyboard.press('Escape');
        await forget(ben);
        await ana.mouse.click(x, y);
        await ben.waitForTimeout(800);
        assert.deepEqual(await seen(ben), []);

        // Hidden for a moment is nothing. Hidden for longer is away, and gone is offline.
        const absent = ben.locator('[data-testid=absent-s0]');
        await ana.evaluate(() => (window as any).hide(true));
        await ben.waitForTimeout(500);
        assert.equal(await absent.count(), 0);
        await absent.getByText('Away').waitFor({ timeout: 6000 });
        await ben.locator('[data-testid=waiting-absent]', { hasText: 'Away' }).waitFor();
        if (shots) await ben.screenshot({ path: `${shots}/away.png` });
        await ana.evaluate(() => (window as any).hide(false));
        await absent.waitFor({ state: 'detached' });
        // Flicking between pages ends on what is true.
        for (let i = 0; i < 21; i++) await ana.evaluate((on) => (window as any).hide(on), i % 2 === 0);
        await absent.getByText('Away').waitFor({ timeout: 6000 });
        await ana.evaluate(() => (window as any).hide(false));
        await absent.waitFor({ state: 'detached' });
        await ana.close();
        await absent.getByText('Offline').waitFor({ timeout: 6000 });
      }
    } finally {
      await b.close();
    }
  });
});

test('a finger still scrolls a table that is taller than its room, at 200% text', async () => {
  await withStack(async (stack) => {
    const b = await browser();
    try {
      const { linkToken } = await push(stack, `${root}/packages/games/hearts`);
      const table = await createTable(stack, linkToken, 4, [1, 2, 3]);
      const { token } = await join(stack, table.tableId, 'Ana');
      const page = await (await b.newContext({ viewport: { width: 640, height: 240 }, hasTouch: true, isMobile: true })).newPage();
      await page.addInitScript(([id, seat]) => {
        if (origin === 'null') return;
        localStorage.setItem('bgc:seats', JSON.stringify({ [id]: JSON.parse(seat) }));
        localStorage.setItem('bgc:settings', JSON.stringify({ text: 200 }));
      }, [table.tableId, JSON.stringify({ token, nickname: 'Ana', game: 'hearts' })]);
      await page.goto(table.joinUrl);
      await canvas(page).waitFor();
      const area = game(page).locator('.stage-area');
      const room = () => area.evaluate((el) => ({ over: el.scrollHeight - el.clientHeight, top: el.scrollTop }));
      for (const end = Date.now() + 5000; Date.now() < end && (await room()).over <= 50; ) await page.waitForTimeout(50);
      assert.ok((await room()).over > 50, 'the table is taller than its room');
      const box = (await area.boundingBox())!;
      // On the bare cloth, where a slide would otherwise point, and not in the margin beside it or on a card. Hex can't show this: its lens takes
      // every finger on the board, so there the margin scrolls.
      const inside = await game(page).locator('.stage').evaluate((stage) => {
        const { left, right } = stage.getBoundingClientRect();
        const { bottom, top } = stage.parentElement!.getBoundingClientRect();
        for (let y = bottom - 6; y > top + 20; y -= 4)
          for (let x = left + 8; x < right; x += 8) {
            const on = document.elementFromPoint(x, y);
            if (on && stage.contains(on) && !on.closest('button, [role=button], [data-drag], .mirror-target, .mirror-handle')) return { x, y: y - top };
          }
        return null;
      });
      assert.ok(inside, 'there is bare cloth to start on');
      const [x, from] = [box.x + inside.x, box.y + inside.y];
      const cdp = await page.context().newCDPSession(page);
      const finger = (type: string, y?: number) => cdp.send('Input.dispatchTouchEvent', { type: type as any, touchPoints: y === undefined ? [] : [{ x, y }] });
      await finger('touchStart', from);
      for (let d = 10; d <= 80; d += 10) await finger('touchMove', from - d);
      await finger('touchEnd');
      await page.waitForTimeout(300);
      assert.ok((await room()).top > 30, `scrolled ${(await room()).top}`);
    } finally {
      await b.close();
    }
  });
});
