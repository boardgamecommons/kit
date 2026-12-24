// What a phone does to a table: Back, a connection that dies in a pocket, an alert while the page is hidden, and names a screen reader can find.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import type { Page } from 'playwright-core';
import { Seat, browser, createTable, join, openDrawer, push, root, waitSeq, withStack, type Stack } from '../../../checks/lib.ts';

type Phone = Window & {
  sockets: WebSocket[];
  /** The network is gone: new connections fail. */
  down?: boolean;
  /** Called as each connection is tried. */
  onTry?: () => void;
  /** The newest connection has died without closing: nothing arrives on it. */
  deaf?: WebSocket;
  /** The game draws nothing, as on a hidden page. */
  undrawn?: boolean;
  alerts: { title: string; tag?: string; url?: string }[];
};

/** A seated player on a phone against `rival`, who plays over a socket. The phone moves first. */
async function table(stack: Stack, linkToken: string) {
  const { tableId, joinUrl } = await createTable(stack, linkToken, 2);
  const me = await join(stack, tableId, 'Sam');
  const rival = new Seat(stack, tableId, (await join(stack, tableId, 'Kim')).token);
  const b = await browser();
  const ctx = await b.newContext({ viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true });
  const page = await ctx.newPage();
  await page.addInitScript((kept) => {
    if (window !== top) return;
    localStorage.setItem('bgc:seats', kept);
    const w = window as unknown as Phone;
    w.sockets = [];
    w.alerts = [];
    const Real = WebSocket;
    window.WebSocket = class extends Real {
      constructor(url: string | URL) {
        super(w.down ? 'ws://127.0.0.1:9/' : url);
        w.sockets.push(this);
        w.onTry?.();
        this.addEventListener('message', (e) => w.deaf === this && e.stopImmediatePropagation());
      }
    };
    const post = MessagePort.prototype.postMessage;
    MessagePort.prototype.postMessage = function (this: MessagePort, m: { t?: string }, ...rest: never[]) {
      if (!(w.undrawn && m?.t === 'frame')) post.call(this, m, ...rest);
    } as typeof post;
  }, JSON.stringify({ [tableId]: { token: me.token, nickname: 'Sam', game: 'Hex' } }));
  await page.goto(joinUrl);
  await page.locator('[data-testid=seat-view]').waitFor();
  await rival.connect();
  return { page, tableId, joinUrl, me: new Seat(stack, tableId, me.token), rival, end: () => b.close() };
}

const drawerOpen = (page: Page) => page.locator('#table-drawer[data-open="true"]');

test('on a phone, Back closes the panel over the table and then leaves it, and every header control has words in it', async () => {
  await withStack(async (stack) => {
    const { linkToken } = await push(stack, `${root}/packages/games/hex`);
    const { page, rival, end } = await table(stack, linkToken);
    try {
      const at = page.url();
      await waitSeq(page, 0);
      // TalkBack reads a button by the text inside it, and passes over one that has only an aria-label.
      const wordless = await page.evaluate(() => [...document.querySelectorAll<HTMLElement>('header.top :is(button, a, summary)')]
        .filter((el) => el.checkVisibility())
        .filter((el) => ![...el.querySelectorAll<HTMLElement>('span')].some((s) => s.checkVisibility() && !s.closest('[aria-hidden]') && s.textContent!.trim()) && !el.innerText.trim())
        .map((el) => el.getAttribute('aria-label')));
      assert.deepEqual(wordless, []);

      await openDrawer(page);
      await page.goBack();
      await drawerOpen(page).waitFor({ state: 'detached' });
      assert.equal(page.url(), at, 'Back closed the drawer and stayed at the table');

      const steps = await page.evaluate(() => history.length);
      for (let i = 0; i < 3; i++) {
        await openDrawer(page);
        await page.keyboard.press('Escape');
        await drawerOpen(page).waitFor({ state: 'detached' });
        await page.waitForFunction(() => !(history.state as { bgcPanel?: true } | null)?.bgcPanel);
      }
      assert.equal(await page.evaluate(() => history.length), steps, 'closing it another way leaves no step behind');
      await page.goBack().catch(() => null);
      assert.notEqual(page.url(), at, 'one more Back leaves the table');

      await page.goto(stack.shellUrl);
      await page.locator('[data-testid=shell-help]').click();
      await page.locator('.help-dialog[open]').waitFor();
      await page.goBack();
      await page.locator('.help-dialog[open]').waitFor({ state: 'detached' });
      assert.equal(new URL(page.url()).pathname, '/', 'Back closed Help and stayed on the page');
    } finally {
      rival.close();
      await end();
    }
  });
});

test('a phone back from sleep or out of signal catches up at once, and says so while it cannot', async () => {
  await withStack(async (stack) => {
    const { linkToken } = await push(stack, `${root}/packages/games/hex`);
    const { page, me, rival, end } = await table(stack, linkToken);
    try {
      await waitSeq(page, 0);
      // The connection dies without a word; the page is told it is looked at again.
      await page.evaluate(() => {
        const w = window as unknown as Phone;
        w.deaf = w.sockets.at(-1);
      });
      const first = await me.connect();
      const seat = first.legalMoves.length ? me : rival;
      seat.send({ t: 'move', move: (first.legalMoves.length ? first : rival.latestFrame()!).legalMoves[0], clientMoveId: 'a' });
      await rival.frameAtLeast(1);
      assert.equal(await page.locator('[data-testid=seat-view]').getAttribute('data-seq'), '0', 'the dead connection brings nothing');
      await page.evaluate(() => document.dispatchEvent(new Event('visibilitychange')));
      await waitSeq(page, 1);
      assert.equal(await page.evaluate(() => (window as unknown as Phone).sockets.length), 2);

      // No signal: the banner says it whole, and the return of the network does not wait out the pause between tries,
      // whether it comes in that pause or in the middle of a try.
      const banner = page.locator('[data-testid=seated] .banner-text');
      for (const midTry of [false, true]) {
        const before = await page.evaluate(() => {
          const w = window as unknown as Phone;
          w.down = true;
          w.sockets.at(-1)!.close();
          return w.sockets.length;
        });
        await page.getByText('Reconnecting…', { exact: true }).waitFor();
        assert.ok(await banner.evaluate((el) => el.scrollWidth <= el.clientWidth), 'the word is not cut off');
        // After the fourth try they are 4 s apart.
        await page.evaluate(([tries, midTry]) => new Promise<void>((done) => {
          const w = window as unknown as Phone;
          const back = () => {
            w.down = false;
            window.dispatchEvent(new Event('online'));
            done();
          };
          w.onTry = () => {
            if (w.sockets.length < tries) return;
            w.onTry = undefined;
            // The page holds the socket once its constructor has returned.
            if (midTry) queueMicrotask(back);
            else w.sockets.at(-1)!.addEventListener('close', () => setTimeout(back, 1000));
          };
        }), [before + 4, midTry] as const);
        await page.waitForFunction(() => !document.querySelector('[data-testid=seated]')!.textContent!.includes('Reconnecting'), undefined, { timeout: 3500 });
      }
    } finally {
      me.close();
      rival.close();
      await end();
    }
  });
});

test('a hidden page tells its player about their turn through the service worker, before the game has drawn it', async () => {
  await withStack(async (stack) => {
    const { linkToken } = await push(stack, `${root}/packages/games/hex`);
    const { page, tableId, me, rival, end } = await table(stack, linkToken);
    try {
      await page.evaluate(() => {
        const w = window as unknown as Phone;
        localStorage.setItem('bgc:settings', JSON.stringify({ notifications: true }));
        // Android's Chrome: allowed, but only through a service worker.
        const Refuses = function () { throw new TypeError('Illegal constructor'); };
        Object.defineProperty(window, 'Notification', { configurable: true, value: Object.assign(Refuses, { permission: 'granted' }) });
        const registration = { showNotification: async (title: string, o: NotificationOptions) => void w.alerts.push({ title, tag: o.tag, url: o.data?.url }) };
        Object.defineProperty(navigator, 'serviceWorker', { configurable: true, value: { getRegistration: async () => registration } });
      });
      const mine = await me.connect();
      const move = (seat: Seat, id: string) => seat.send({ t: 'move', move: seat.latestFrame()!.legalMoves[0], clientMoveId: id });
      let seq = 0;
      if (!mine.legalMoves.length) {
        move(rival, 'r0');
        await me.frameAtLeast(++seq);
      }
      move(me, 'm0');
      await rival.frameAtLeast(++seq);
      await waitSeq(page, seq);
      await page.evaluate(() => {
        (window as unknown as Phone).undrawn = true;
        Object.defineProperty(document, 'hidden', { configurable: true, get: () => true });
      });
      move(rival, 'r1');
      await page.waitForFunction(() => (window as unknown as Phone).alerts.length > 0);
      const alerts = await page.evaluate(() => (window as unknown as Phone).alerts);
      assert.deepEqual(alerts, [{ title: 'Your turn — Hex', tag: `bgc-table-${tableId}`, url: `/t/${tableId}` }]);
    } finally {
      me.close();
      rival.close();
      await end();
    }
  });
});

test('with the largest text, every header button stays on the screen of a phone held sideways', async () => {
  await withStack(async (stack) => {
    const b = await browser();
    try {
      const { linkToken } = await push(stack, `${root}/packages/games/hearts`);
      const table = await createTable(stack, linkToken, 4, [1, 2, 3]);
      const { token } = await join(stack, table.tableId, 'Ana');
      const page = await (await b.newContext({ viewport: { width: 640, height: 360 }, hasTouch: true, isMobile: true })).newPage();
      await page.addInitScript(([id, seat]) => {
        if (origin === 'null') return;
        localStorage.setItem('bgc:seats', JSON.stringify({ [id]: JSON.parse(seat) }));
        localStorage.setItem('bgc:settings', JSON.stringify({ text: 200, motion: 'off' }));
      }, [table.tableId, JSON.stringify({ token, nickname: 'Ana', game: 'hearts' })]);
      await page.goto(table.joinUrl);
      const confirm = page.locator('header.top .confirm-btn');
      await confirm.waitFor();
      const fits = async (when: string) => {
        for (const width of [480, 560, 640, 720, 800]) {
          await page.setViewportSize({ width, height: 360 });
          await page.waitForTimeout(100);
          const buttons = await page.locator('header.top :is(button, summary)').evaluateAll((all) =>
            all.filter((el) => el.checkVisibility()).map((el) => ({ name: el.getAttribute('aria-label') ?? el.textContent, left: el.getBoundingClientRect().left, right: el.getBoundingClientRect().right })));
          assert.ok(buttons.length >= 4, `${buttons.length} buttons`);
          assert.deepEqual(buttons.filter(({ left, right }) => left < 0 || right > width), [], `${when}, ${width} px wide`);
        }
      };
      await fits('before a move');
      // A pass has the longest words a Reference game puts on the button.
      const cards = page.frameLocator('iframe').locator('.mirror-target:not([disabled]):not([aria-disabled=true])');
      await cards.first().waitFor();
      for (let i = 0; i < (await cards.count()) && !(await confirm.getAttribute('data-ready')); i++) {
        await cards.nth(i).focus();
        await page.keyboard.press('Enter');
        await page.waitForTimeout(120);
      }
      assert.match((await confirm.getAttribute('aria-label'))!, /^Pass 3 cards/);
      await fits('with a pass chosen');
    } finally {
      await b.close();
    }
  });
});
