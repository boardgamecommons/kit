// The figures at a table act out what their players do: quick reactions, waves, knocks, high fives and shakes (boardgamecommons#170).
import assert from 'node:assert/strict';
import { test } from 'node:test';
import type { Page } from 'playwright-core';
import { browser, createTable, join, openDrawer, push, root, withStack } from '../../../checks/lib.ts';

const game = (page: Page) => page.frameLocator('iframe[data-testid=game-frame], iframe').first();
/** As the room would say it, without its pauses. */
const told = (page: Page, message: object) => page.evaluate((m) => (window as any).sockets.at(-1).onmessage({ data: JSON.stringify(m) }), message);
const reaction = (seat: string, id: string) => ({ t: 'reaction', event: { id: `${seat}-${id}`, seat, reaction: id, ts: Date.now() } });
/** Notes each sign a figure shows, and each figure that rocks further than it does by itself. */
const watch = (page: Page) => game(page).locator('.figures').evaluate((el) => {
  const did: string[] = ((window as any).did = []);
  new MutationObserver((all) => {
    for (const { target } of all) {
      const part = target as SVGElement;
      const seat = part.closest<HTMLElement>('.figure')?.dataset.seat;
      if (part.dataset.sign && part.style.display === '') did.push(`${seat} ${part.dataset.sign}`);
      const rock = part.dataset.p === 'root' && Math.abs(Number(/rotate\((\S+)/.exec(part.getAttribute('transform') ?? '')?.[1]));
      if (rock && rock > 5) did.push(`${seat} rocks`);
    }
  }).observe(el, { subtree: true, attributes: true, attributeFilter: ['style', 'transform'] });
});
const did = (page: Page) => game(page).locator('.figures').evaluate(() => [...new Set((window as any).did as string[])].sort());
const forget = (page: Page) => game(page).locator('.figures').evaluate(() => void ((window as any).did.length = 0));
const until = async (page: Page, ...want: string[]) => {
  let saw: string[] = [];
  for (const end = Date.now() + 8000; Date.now() < end; await page.waitForTimeout(40)) if (want.every((w) => saw.includes(w))) return;
    else saw = await did(page);
  assert.fail(`wanted ${want.join(', ')}, saw ${saw.join(', ')}`);
};

test('each player’s figure acts out what they do, and a muted player’s keeps still', async () => {
  await withStack(async (stack) => {
    const b = await browser();
    try {
      const { linkToken } = await push(stack, `${root}/packages/games/hex`);
      const table = await createTable(stack, linkToken, 2);
      const open = async (nickname: string) => {
        const { token } = await join(stack, table.tableId, nickname);
        const page = await (await b.newContext({ viewport: { width: 1280, height: 800 } })).newPage();
        await page.addInitScript(([id, seat]) => {
          if (origin === 'null') return;
          localStorage.setItem('bgc:seats', JSON.stringify({ [id]: JSON.parse(seat) }));
          const Real = WebSocket;
          const sockets: WebSocket[] = ((window as any).sockets = []);
          (window as any).WebSocket = class extends Real {
            constructor(url: string) {
              super(url);
              sockets.push(this);
            }
          };
        }, [table.tableId, JSON.stringify({ token, nickname, game: 'hex' })]);
        return page;
      };
      const [ana, ben] = [await open('Ana'), await open('Ben')];
      for (const page of [ana, ben]) await page.goto(table.joinUrl);
      for (const page of [ana, ben]) {
        await game(page).locator('.figure[data-seat=s1] svg').waitFor();
        await watch(page);
      }

      // A real reaction, on both screens, at the seat of whoever sent it.
      await openDrawer(ana);
      await ana.locator('#tab-chat').click();
      await ana.locator('[data-testid=reaction-clap]').click();
      for (const page of [ana, ben]) await until(page, 's0 clap');
      assert.ok(!(await did(ben)).some((d) => d.startsWith('s1')), 'nobody else claps');

      for (const id of ['thumbs-up', 'suspicious', 'laugh', 'shrug', 'alert']) {
        await told(ben, reaction('s0', id));
        await until(ben, `s0 ${id}`);
      }
      await told(ben, { t: 'hand', seat: 's0', hand: { t: 'wave' } });
      await until(ben, 's0 wave');
      await told(ben, { t: 'hand', seat: 's1', hand: { t: 'knock', at: { x: 0.2, y: 0.2 } } });
      await until(ben, 's1 knock'); // this player's own
      for (const hand of [{ t: 'five', with: 's1' }, { t: 'shake', power: 1, seed: 5 }]) {
        await ben.waitForTimeout(2000); // the last act is over
        await forget(ben);
        await told(ben, { t: 'hand', seat: 's0', hand });
        await until(ben, 's0 rocks', 's1 rocks');
      }

      await openDrawer(ben);
      await ben.locator('[data-testid=person-s0]').click();
      await ben.locator('[data-testid=mute-player]').click();
      await ben.waitForTimeout(2000);
      await forget(ben);
      await told(ben, reaction('s0', 'laugh'));
      for (const hand of [{ t: 'wave' }, { t: 'five', with: 's1' }, { t: 'shake', power: 1, seed: 5 }]) await told(ben, { t: 'hand', seat: 's0', hand });
      await ben.waitForTimeout(800);
      assert.deepEqual(await did(ben), []);
    } finally {
      await b.close();
    }
  });
});
