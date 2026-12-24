// The waiting table of "Play with people" (boardgamecommons#117) in a real browser: practising with the seat kept, being called back when
// the match starts, and bots only once somebody has waited.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import type { Page } from 'playwright-core';
import { api, browser, push, root, withStack, type Stack } from '../../../checks/lib.ts';

const play = async (stack: Stack, link: string, who: string) => {
  const r = await api(stack, 'POST', `/api/v1/links/${link}/play`, { nickname: who, testerId: `tester-${who}`, pace: 'live' });
  assert.equal(r.status, 200, JSON.stringify(r.body));
  return r.body as { tableId: string; seat: string; token: string };
};

test('waiting for people: practise with the seat kept, a call when the match starts, and bots after a minute', async () => {
  await withStack(async (stack) => {
    const { linkToken: link } = await push(stack, `${root}/packages/games/hex`);
    const b = await browser();
    try {
      /** A page of somebody who has just pressed "Play with people". */
      const arrive = async (who: string, before = async (_: Page): Promise<unknown> => undefined): Promise<{ page: Page; tableId: string; token: string }> => {
        const { tableId, token } = await play(stack, link, who);
        const page = await (await b.newContext({ viewport: { width: 390, height: 844 } })).newPage();
        await page.clock.install();
        await before(page);
        await page.addInitScript(([id, seat]) => localStorage.getItem('bgc:seats') ?? localStorage.setItem('bgc:seats', JSON.stringify({ [id]: seat })), [tableId, { token, nickname: who, game: 'Hex', link }] as const);
        await page.goto(`${stack.shellUrl}/t/${tableId}`);
        return { page, tableId, token };
      };
      const ana = await arrive('Ana');
      const lobby = ana.page.getByTestId('waiting-lobby');
      await lobby.getByText('Nobody else yet').waitFor();
      assert.equal(await lobby.getByTestId('start-with-bots').count(), 0, 'bots are not offered at once');

      await lobby.getByTestId('practise').click();
      await ana.page.waitForURL((url) => url.pathname.startsWith('/t/') && !url.pathname.includes(ana.tableId));
      const bar = ana.page.getByTestId('waiting-bar');
      await bar.getByText('Hex: nobody else yet').waitFor();
      await ana.page.getByTestId('game-frame').waitFor();

      const ben = await arrive('Ben');
      assert.equal(ben.tableId, ana.tableId, 'the seat was kept');
      await ana.page.locator('[data-testid=waiting-bar][data-state=started]').waitFor();
      await bar.getByTestId('waiting-bar-go').click();
      await ana.page.waitForURL(`**/t/${ana.tableId}`);
      await ana.page.locator('[data-testid=seat-view][data-seq="0"]').waitFor();
      assert.equal(await bar.count(), 0);
      const names = async (id: string) => (await api(stack, 'GET', `/api/v1/tables/${id}`)).body.seats.map((s: any) => (s.bot ? 'bot' : s.nickname));
      assert.deepEqual(await names(ana.tableId), ['Ana', 'Ben']);

      const cy = await arrive('Cy');
      await cy.page.getByTestId('waiting-lobby').getByText('Nobody else yet').waitFor();
      await cy.page.clock.fastForward(61_000);
      await cy.page.getByTestId('start-with-bots').click();
      await cy.page.locator('[data-testid=seat-view][data-seq]').waitFor();
      assert.deepEqual(await names(cy.tableId), ['Cy', 'bot'], 'and the bot is shown as one');

      // Leaving takes one press and a yes, and leaves an open seat, not a bot.
      const dee = await arrive('Dee');
      await dee.page.getByTestId('lobby-leave').click();
      await dee.page.getByTestId('lobby-confirm-leave').click();
      await dee.page.waitForURL('**/queue');
      assert.deepEqual(await names(dee.tableId), [null, null]);
      assert.equal(await dee.page.evaluate(() => localStorage.getItem('bgc:seats')), '{}');
      assert.equal(await dee.page.getByTestId('waiting-bar').count(), 0);

      // A browser with alerts, which headless Chromium has not: one press asks, and this table's seat is told where to send them.
      const eve = await arrive('Eve', (page) => page.addInitScript(() => {
        const sub = { endpoint: 'https://push.example/eve', toJSON: () => ({ endpoint: 'https://push.example/eve', keys: { p256dh: 'BPk', auth: 'aa' } }), options: {} };
        const reg = { active: {}, pushManager: { getSubscription: async () => sub, subscribe: async () => sub } };
        Object.assign(window, { PushManager: class {}, Notification: class { static permission = 'default'; static async requestPermission(): Promise<string> { return (this.permission = 'granted'); } } });
        Object.defineProperty(navigator, 'serviceWorker', { value: { getRegistration: async () => reg, register: async () => reg, ready: Promise.resolve(reg), addEventListener() {} } });
      }));
      let told: any;
      await eve.page.route('**/push-subscription', (route) => ((told = [route.request().url(), route.request().postDataJSON()]), route.fulfill({ json: { ok: true } })));
      await eve.page.getByTestId('alert-me').click();
      await eve.page.getByTestId('alerts-on').waitFor();
      assert.ok(told[0].includes(`/tables/${eve.tableId}/`));
      assert.equal(told[1].subscription.endpoint, 'https://push.example/eve');
    } finally {
      await b.close();
    }
  });
});
