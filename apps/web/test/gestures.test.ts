// Shaking the table, high fives and nudges between two real pages (boardgamecommons#171). The room's own limits are in
// packages/runtime/test/hands.test.ts.
import { selectPart } from '../../../scripts/test-parts.ts';
import assert from 'node:assert/strict';
import { test } from 'node:test';
import type { Page } from 'playwright-core';
import { GAMES, api, browser, createTable, join, openDrawer, push, root, withStack } from '../../../checks/lib.ts';

const part = selectPart(import.meta.filename);

const game = (page: Page) => page.frameLocator('iframe[data-testid=game-frame], iframe').first();
const canvas = (page: Page) => game(page).locator('canvas.hands');
const shook = (page: Page) => canvas(page).evaluate((el: HTMLElement) => el.dataset.shook ?? '');
const until = async (page: Page, what: string, is: () => Promise<boolean>) => {
  for (const end = Date.now() + 8000; Date.now() < end; await page.waitForTimeout(40)) if (await is()) return;
  assert.fail(`never ${what}`);
};
/** As the room would say it, without its pauses between shakes. */
const told = (page: Page, seat: string, hand: object) => page.evaluate(([s, h]) => {
  (window as any).sockets.at(-1).onmessage({ data: JSON.stringify({ t: 'hand', seat: s, hand: h }) });
}, [seat, hand] as const);
const forget = (page: Page) => canvas(page).evaluate((el: HTMLElement) => void delete el.dataset.shook);

if (part('cards') || part('boards')) test('a shake is felt at the other player’s table, and leaves every piece where it was', async () => {
  await withStack(async (stack) => {
    const b = await browser();
    try {
      for (const name of GAMES) {
        if (!part(name === 'hearts' || name === 'hex' ? 'cards' : 'boards')) continue;
        const { linkToken } = await push(stack, `${root}/packages/games/${name}`);
        const table = await createTable(stack, linkToken, name === 'hearts' ? 4 : 2, name === 'hearts' ? [2, 3] : []);
        const open = async (nickname: string, viewport = { width: 1280, height: 800 }, more = {}) => {
          const { body: { token } } = await api(stack, 'POST', `/api/v1/tables/${table.tableId}/join`, { nickname, testerId: `browser-${nickname}` });
          const page = await (await b.newContext({ viewport, ...more })).newPage();
          await page.addInitScript(([id, seat, testerId]) => {
            if (origin === 'null') return;
            localStorage.setItem('bgc:seats', JSON.stringify({ [id]: JSON.parse(seat) }));
            localStorage.setItem('bgc:testerId', testerId);
            localStorage.setItem('bgc:settings', JSON.stringify({ text: 100, motion: '1x', graphics: 'compatibility' }));
            const Real = WebSocket;
            const sockets: WebSocket[] = ((window as any).sockets = []);
            (window as any).WebSocket = class extends Real {
              constructor(url: string) {
                super(url);
                sockets.push(this);
              }
            };
          }, [table.tableId, JSON.stringify({ token, nickname, game: name }), `browser-${nickname}`]);
          return page;
        };
        const ana = await open('Ana', name === 'hex' ? { width: 412, height: 780 } : undefined);
        const ben = await open('Ben');
        const sent: any[] = [];
        ana.on('websocket', (ws) => ws.on('framesent', (f) => void sent.push(JSON.parse(String(f.payload)))));
        for (const page of [ana, ben]) await page.goto(table.joinUrl);
        for (const page of [ana, ben]) await canvas(page).waitFor();
        // The pieces as drawn, and where each can be pressed. The figures beside them are never quite still.
        const picture = (page: Page) => game(page).locator('.stage').evaluate((el) =>
          (el.querySelector('canvas.stage-paint') as HTMLCanvasElement).toDataURL() + JSON.stringify([...el.querySelectorAll('.mirror-target')].map((t) => t.getBoundingClientRect())));
        // The deal is over once nothing has moved for a while. A slow machine takes longer over it.
        let before = '';
        await until(ben, 'finished dealing', async () => {
          const was = before;
          before = await picture(ben);
          if (before !== was) await ben.waitForTimeout(1500);
          return before === was;
        });

        await openDrawer(ana);
        await ana.locator('[data-testid=shake-table]').click();
        const during = until(ben, 'moving pieces', async () => (await picture(ben)) !== before);
        await until(ben, 'shaken', async () => (await shook(ben)) === 's0:moved');
        await until(ana, 'shaken too', async () => (await shook(ana)) === 's0:moved');
        await game(ben).locator('[data-live-announcer=hands]', { hasText: 'Ana shook the table' }).waitFor({ state: 'attached' });
        await during;
        await until(ben, `as it was again at ${name}`, async () => (await picture(ben)) === before);
        if (name === 'hearts') {
          // The table's edge, drawn outwards.
          await ana.locator('button.drawer-toggle').click();
          await ana.waitForTimeout(600); // the table takes the drawer's room
          const edge = (await game(ana).locator('.stage').boundingBox())!;
          const [x, y] = [edge.x + edge.width * 0.08, edge.y + edge.height / 2];
          sent.length = 0;
          await ana.mouse.move(x, y);
          await ana.mouse.down();
          await ana.mouse.move(x - 60, y, { steps: 6 });
          await ana.mouse.up();
          await until(ana, 'pulled', async () => sent.some((m) => m.t === 'shake'));
          assert.deepEqual(sent.map((m) => m.t).filter((t) => t !== 'sync'), ['shake'], 'a pull neither points nor knocks');

          // Nothing jolts a player with a card in the hand, or for a second after, and their phone moving is no shake.
          const card = (await game(ben).locator('.mirror-target[data-item*="hand"], .mirror-target').last().boundingBox())!;
          await ben.mouse.move(card.x + card.width / 2, card.y + card.height / 2);
          await ben.mouse.down();
          await ben.mouse.move(card.x, card.y - 80, { steps: 6 });
          await forget(ben);
          await told(ben, 's0', { t: 'shake', power: 1, seed: 5 });
          await until(ben, 'told', async () => (await shook(ben)) !== '');
          assert.equal(await shook(ben), 's0:still');
          await ben.mouse.up();
          await ben.waitForTimeout(1300);
          await forget(ben);
          await told(ben, 's0', { t: 'shake', power: 1, seed: 5 });
          await until(ben, 'told', async () => (await shook(ben)) !== '');
          assert.equal(await shook(ben), 's0:moved');
        }
        if (name !== 'hex') continue;

        // On a phone the drawer covers the table, so it makes room for the shake.
        assert.equal(await ana.locator('#table-drawer[data-open="true"]').count(), 0);
        await openDrawer(ana);
        assert.equal(await ana.locator('[data-testid=shake-table]').getAttribute('aria-disabled'), 'true', 'the table is resting');
        sent.length = 0;
        await ana.locator('[data-testid=shake-table]').click({ force: true });
        assert.deepEqual(sent.filter((m) => m.t === 'shake'), []);

        // One hand up, then the other.
        await ana.locator('[data-testid=high-five]').click();
        const hands = (page: Page) => canvas(page).evaluate((el: HTMLElement) => el.dataset.hands ?? '');
        await until(ben, 'a hand up', async () => (await hands(ben)) === 's0:open');
        await openDrawer(ben);
        await ben.locator('[data-testid=high-five]').click();
        for (const page of [ana, ben]) await until(page, 'a high five', async () => (await hands(page)).split(' ').sort().join() === 's0:open,s1:open');
        await game(ana).locator('[data-live-announcer=hands]', { hasText: 'Ben and you high-fived' }).waitFor({ state: 'attached' });

        // Whoever waits may nudge the player who is due, once.
        const anaMoves = (await ana.locator('[data-testid=seat-view]').getAttribute('data-your-turn')) === 'true';
        const [due, waits, seat] = anaMoves ? [ana, ben, 's0'] : [ben, ana, 's1'];
        for (const page of [ana, ben]) if (!(await page.locator('#table-drawer[data-open="true"]').count())) await openDrawer(page);
        const nudge = waits.locator(`[data-testid=nudge-${seat}]`);
        await nudge.waitFor({ timeout: 12_000 });
        assert.equal(await due.locator('[data-testid^=nudge-]').count(), 0);
        await nudge.click();
        await game(due).locator('[data-live-announcer=hands]', { hasText: 'nudged you' }).waitFor({ state: 'attached' });
        await nudge.waitFor({ state: 'detached' });

        // Turned off, muted, holding a piece or without motion, nothing moves.
        const quake = { t: 'shake', power: 1, seed: 5 };
        const setting = (more: object) => ben.evaluate((s) => {
          localStorage.setItem('bgc:settings', JSON.stringify({ ...JSON.parse(localStorage.getItem('bgc:settings')!), ...s }));
          dispatchEvent(new Event('bgc:settings'));
        }, more);
        const feels = async () => {
          await forget(ben);
          await told(ben, 's0', quake);
          await ben.waitForTimeout(300);
          return shook(ben);
        };
        assert.equal(await feels(), 's0:moved');
        await setting({ shakes: false });
        assert.equal(await feels(), '');
        await setting({ shakes: true, motion: 'off' });
        await ben.waitForTimeout(1500);
        const still = await game(ben).locator('.stage').evaluate((el) => el.getAnimations().length);
        assert.equal(await feels(), 's0:still');
        assert.equal(await game(ben).locator('.stage').evaluate((el) => el.getAnimations().length), still, 'the table does not move');
        assert.ok(Number(await game(ben).locator('.stage .rim').evaluate((el) => getComputedStyle(el).opacity)) === 1, 'the rim is lit');
        await setting({ motion: '1x' });
        await ben.locator('[data-testid=person-s0]').click();
        await ben.locator('[data-testid=mute-player]').click();
        assert.equal(await feels(), '');
        await told(ben, 's1', { t: 'five', with: 's0' });
        await told(ben, 's0', { t: 'nudge', to: 's1' });
        await ben.waitForTimeout(200);
        assert.equal(await hands(ben), '');
        await ben.locator('[data-testid=mute-player]').click();

        // Shaking the phone and pulling the table's edge ask for the same thing, once the table has rested.
        const swing = () => ana.evaluate(async () => {
          for (let t = 0; t < 1200; t += 16) {
            const x = Math.sin((t / 1000) * 4 * 2 * Math.PI) * 25;
            dispatchEvent(Object.assign(new Event('devicemotion'), { accelerationIncludingGravity: { x, y: 0, z: 9.8 } }));
            await new Promise((done) => setTimeout(done, 16));
          }
        });
        await until(ana, 'rested', async () => {
          await ana.waitForTimeout(1000);
          return (await ana.locator('[data-testid=shake-table]').getAttribute('aria-disabled')) === null;
        }).catch(() => ana.waitForTimeout(15_000));
        await forget(ben);
        const sharing = (shareTouch: boolean) => ana.evaluate((on) => {
          localStorage.setItem('bgc:settings', JSON.stringify({ ...JSON.parse(localStorage.getItem('bgc:settings')!), shareTouch: on }));
          dispatchEvent(new Event('bgc:settings'));
        }, shareTouch);
        await sharing(false);
        sent.length = 0;
        await swing();
        assert.deepEqual(sent.filter((m) => m.t === 'shake'), [], 'a player who shares no hand shakes nothing by moving');
        await sharing(true);
        await swing();
        await until(ben, 'shaken by the phone', async () => (await shook(ben)) === 's0:moved');
      }
    } finally {
      await b.close();
    }
  });
});

if (part('timing')) test('a game built before shakes and high fives is offered none, and never takes one for a wave', async () => {
  await withStack(async (stack) => {
    const files = {
      'rules.js': `globalThis.__bgc = (op, json) => {
        const a = JSON.parse(json);
        const status = (s) => ({ activeSeats: s.over ? [] : ['s0'], outcome: s.over ? { winners: ['s0'] } : null });
        return JSON.stringify(
          op === 'setup' ? { over: false } : op === 'status' ? status(a.state) : op === 'apply' ? { ok: true, legal: true, state: { over: true }, events: [] }
          : op === 'view' ? { ...status(a.state), view: {}, legalMoves: a.state.over || a.seat !== 's0' ? [] : [{ go: 1 }] } : op === 'secrets' ? [] : {});
      };`,
      'ui/index.html': '<!doctype html><html><head><script src="main.js" defer></script></head><body><p>Old</p></body></html>',
      'ui/main.js': `heard = [];
        addEventListener('message', (e) => {
          if (e.data?.t !== 'bgc-init') return;
          port = e.ports[0];
          port.onmessage = ({ data }) => {
            if (data.t === 'frame') port.postMessage({ t: 'shown', seq: data.frame.seq });
            if (data.t === 'hand') heard.push(data.hand.t);
          };
          port.postMessage({ t: 'ready', v: 1, catchUp: true });
        });`,
    };
    const { status, body } = await api(stack, 'POST', '/api/v1/publish', {
      manifest: { id: 'old', name: 'Old', version: '1.0.0', licence: 'MIT', assetLicences: ['CC0-1.0'], ai: { art: 'none', audio: 'none', text: 'none', code: 'none' }, minSeats: 2, maxSeats: 2, ui: 'ui/index.html' },
      files: Object.fromEntries(Object.entries(files).map(([path, text]) => [path, Buffer.from(text).toString('base64')])),
    });
    assert.equal(status, 200, body.error);
    const { tableId, joinUrl } = await createTable(stack, body.linkToken, 2);
    const { token } = await join(stack, tableId, 'Ana');
    await join(stack, tableId, 'Ben');
    const b = await browser();
    try {
      const page = await b.newPage();
      await page.addInitScript(([id, token]) => {
        if (window !== top) return;
        localStorage.setItem('bgc:seats', JSON.stringify({ [id]: { token, nickname: 'Ana', game: 'old' } }));
        const Real = WebSocket;
        const sockets: WebSocket[] = ((window as any).sockets = []);
        (window as any).WebSocket = class extends Real {
          constructor(url: string) {
            super(url);
            sockets.push(this);
          }
        };
      }, [tableId, token]);
      await page.goto(joinUrl);
      await page.locator('[data-testid=seat-view][data-seq="0"]').waitFor();
      const frame = page.frames().find((f) => f !== page.mainFrame())!;
      const heard = () => frame.evaluate(() => (globalThis as any).heard as string[]);
      const all = async () => {
        for (const hand of [{ t: 'shake', power: 1, seed: 1 }, { t: 'raise' }, { t: 'five', with: 's0' }, { t: 'nudge', to: 's0' }, { t: 'wave' }]) await told(page, 's1', hand);
        await until(page, 'waved at', async () => (await heard()).includes('wave'));
        return heard();
      };
      await openDrawer(page);
      assert.deepEqual(await all(), ['wave']);
      assert.equal(await page.locator('.table-gestures').count(), 0);
      // Once a game says it shows them, it has them all.
      await frame.evaluate(() => ((globalThis as any).heard.length = 0, (globalThis as any).port.postMessage({ t: 'gestures' })));
      await page.locator('.table-gestures').waitFor();
      assert.deepEqual(await all(), ['shake', 'raise', 'five', 'nudge', 'wave']);
    } finally {
      await b.close();
    }
  });
});

if (part('timing')) test('on a device slow to paint, a shake takes no longer', async () => {
  await withStack(async (stack) => {
    const { linkToken } = await push(stack, `${root}/packages/games/terraces`);
    const { tableId, joinUrl } = await createTable(stack, linkToken, 2);
    const { token } = await join(stack, tableId, 'Ana');
    await join(stack, tableId, 'Ben');
    const b = await browser();
    try {
      const page = await b.newPage();
      await page.addInitScript(([id, token]) => {
        if (window !== top) return;
        localStorage.setItem('bgc:seats', JSON.stringify({ [id]: { token, nickname: 'Ana', game: 'terraces' } }));
        localStorage.setItem('bgc:settings', JSON.stringify({ text: 100, motion: '1x', graphics: 'compatibility' }));
      }, [tableId, token]);
      await page.goto(joinUrl);
      await canvas(page).waitFor();
      await page.waitForTimeout(3000); // the tiles are dealt, or nearly: a piece still moving only makes the test harder
      const ms = await game(page).locator('.stage').evaluate(async (el) => {
        const g = (el.querySelector('canvas.stage-paint') as HTMLCanvasElement).getContext('2d')!;
        const wipe = g.clearRect;
        let painted = 0;
        g.clearRect = (...box) => {
          for (const end = performance.now() + 30; performance.now() < end; );
          painted = performance.now();
          wipe.apply(g, box);
        };
        const began = performance.now();
        dispatchEvent(new CustomEvent('bgc:shake', { detail: { seed: 5, power: 1 } }));
        do await new Promise((done) => setTimeout(done, 500));
        while (performance.now() - painted < 450);
        return painted - began;
      });
      assert.ok(ms > 700 && ms < 1500, `a shake of 900 ms took ${Math.round(ms)}`);
    } finally {
      await b.close();
    }
  });
});
