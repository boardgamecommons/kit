// Muting, blocking and reporting from a player's name, and the host's chat switches, in a real browser (boardgamecommons#98).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import type { Page } from 'playwright-core';
import { api, browser, createTable, openDrawer, push, root, Seat, withStack } from '../../../checks/lib.ts';

const axeSource = readFileSync(join(root, 'node_modules/axe-core/axe.min.js'), 'utf8');
const shots = process.env.CAPTURE_SCREENSHOTS; // a folder to put pictures in

async function assertAccessible(page: Page, label: string) {
  await page.evaluate(axeSource);
  const found = await page.evaluate(async () => (window as any).axe.run(document.getElementById('table-drawer')!, {
    runOnly: { type: 'tag', values: ['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa', 'wcag22aa'] },
    resultTypes: ['violations'],
  }));
  assert.deepEqual(found.violations.map((v: any) => `${v.id}: ${v.nodes.map((n: any) => n.target).join(' ')}`), [], label);
}

test('a muted seat is silent for the muter alone; block, report and the host switches work from the table', async () => {
  await withStack(async (stack) => {
    const { linkToken } = await push(stack, `${root}/packages/games/hearts`);
    const { tableId, joinUrl } = await createTable(stack, linkToken, 4, [3]);
    const b = await browser();
    try {
      const open = async (name: string) => {
        const page = await (await b.newContext({ viewport: { width: 1280, height: 800 }, colorScheme: 'dark', bypassCSP: true })).newPage();
        await page.goto(joinUrl);
        await page.locator('input[name=nickname]').fill(name);
        await page.locator('[data-testid=join]').click();
        await page.locator('[data-testid=seat-view], [data-testid=waiting-lobby]').first().waitFor();
        return page;
      };
      const ana = await open('Ana'); // s0, so the host
      const cleo = await open('Cleo');
      const joined = (await api(stack, 'POST', `/api/v1/tables/${tableId}/join`, { nickname: 'Ben', testerId: 'ben' })).body as { token: string };
      const ben = new Seat(stack, tableId, joined.token);
      await ben.connect();
      let sent = 0;
      const say = async (text: string) => {
        const heard = ben.next((m) => m.t === 'chat' && m.message.text === text);
        ben.send({ t: 'chat', text, clientMessageId: `ben-${++sent}` });
        await heard;
      };
      for (const page of [ana, cleo]) {
        await page.locator('[data-testid=seat-view]').waitFor();
        await openDrawer(page);
        await page.locator('#tab-chat').click();
      }
      const messages = (page: Page) => page.locator('[data-testid=chat-message]').allTextContents();
      const sees = (page: Page, text: string) => page.locator('[data-testid=chat-message]', { hasText: text }).waitFor();

      // Mute, by keyboard, from the name on a message. Every message that seat sent goes, and stays gone.
      await say('first line');
      await sees(ana, 'first line');
      await sees(cleo, 'first line');
      // Watches the page from here on, so a message that shows for one frame is caught too.
      await ana.evaluate(() => {
        (window as any).seen = [];
        new MutationObserver(() => {
          for (const text of ['second line', 'reacted with']) if (document.body.textContent!.includes(text)) (window as any).seen.push(text);
        }).observe(document.body, { childList: true, subtree: true, characterData: true });
      });
      await ana.locator('[data-testid=chat-person]').focus();
      await ana.keyboard.press('Enter');
      await ana.keyboard.press('Tab');
      assert.equal(await ana.evaluate(() => (document.activeElement as HTMLElement).dataset.testid), 'mute-player');
      if (shots) await ana.screenshot({ path: `${shots}/message-options-desktop.png` });
      await assertAccessible(ana, 'message options, dark');
      await ana.keyboard.press('Enter');
      await ana.locator('[data-testid=chat-hidden-notice]').waitFor();
      assert.equal(await ana.evaluate(() => document.activeElement!.textContent), 'Undo', 'focus is not lost with the message');
      await say('second line');
      ben.send({ t: 'reaction', reaction: 'clap' });
      await sees(cleo, 'second line');
      await cleo.locator('[data-testid=reaction-toast]', { hasText: 'reacted with' }).waitFor();
      // Cleo speaks last, so by the time Ana reads that, Ben's message and reaction have reached Ana's page as well.
      await cleo.locator('[data-testid=chat-input]').fill('Cleo here');
      await cleo.locator('[data-testid=chat-send]').click();
      await sees(ana, 'Cleo here');
      assert.equal((await messages(ana)).length, 1);
      assert.deepEqual(await ana.evaluate(() => (window as any).seen), [], 'nothing from the muted seat was ever on the page');

      // Kept for this table: a reload doesn't bring them back. Nor does the unread count.
      await ana.reload();
      await ana.locator('[data-testid=seat-view]').waitFor();
      await say('third line');
      await sees(cleo, 'third line');
      assert.equal(await ana.locator('[data-testid=chat-unread-badge]').count(), 0);
      await openDrawer(ana);
      assert.equal(await ana.locator('[data-testid=hidden-s2]').textContent(), 'Muted');
      await ana.locator('[data-testid=person-s2]').click();
      if (shots) await ana.screenshot({ path: `${shots}/seat-options-desktop.png` });
      await assertAccessible(ana, 'seat options, dark');
      await ana.locator('[data-testid=mute-player]').click(); // Unmute
      await ana.locator('#tab-chat').click();
      await sees(ana, 'third line');
      assert.equal((await messages(ana)).length, 4);

      // Report.
      await ana.locator('[data-testid=chat-person]').last().click();
      await ana.locator('[data-testid=report-message]').click();
      await ana.locator('[data-testid=report-message]', { hasText: 'Reported' }).waitFor();

      // Block hides them too, says so in the seat list, and is undone from Settings.
      await ana.locator('[data-testid=block-player]').click();
      await ana.locator('[data-testid=chat-hidden-notice]', { hasText: 'Ben blocked' }).waitFor();
      assert.equal((await messages(ana)).length, 1, 'only Cleo is left');
      await ana.reload();
      await ana.locator('[data-testid=seat-view]').waitFor();
      await openDrawer(ana);
      await ana.locator('[data-testid=hidden-s2]', { hasText: 'Blocked' }).waitFor();
      await ana.locator('.settings summary').click();
      await ana.locator('[data-testid=blocked-players]', { hasText: 'Ben' }).waitFor();
      if (shots) await ana.screenshot({ path: `${shots}/blocked-players-desktop.png` });
      await ana.locator('button[aria-label="Unblock Ben"]').click();
      await ana.locator('[data-testid=blocked-players]').waitFor({ state: 'detached' });
      await ana.locator('.settings summary').click();

      // A refused message comes back to be changed. The host can turn the filter off, then chat off.
      await cleo.locator('[data-testid=chat-input]').fill('oh sh1t');
      await cleo.locator('[data-testid=chat-send]').click();
      await cleo.locator('[data-testid=chat-error]', { hasText: 'Not sent' }).waitFor();
      assert.equal(await cleo.locator('[data-testid=chat-input]').inputValue(), 'oh sh1t');
      assert.equal(await cleo.locator('[data-testid=chat-settings-toggle]').count(), 0, 'only the host has the switches');
      await ana.locator('#tab-chat').click();
      await ana.locator('[data-testid=chat-settings-toggle]').click();
      await ana.locator('[data-testid=chat-filter]').click();
      await ana.locator('[data-testid=chat-filter][aria-checked=false]').waitFor();
      await cleo.locator('[data-testid=chat-send]').click();
      await sees(cleo, 'oh sh1t');
      await ana.locator('[data-testid=chat-reactions-only]').click();
      await cleo.locator('[data-testid=chat-reactions-only-label]').waitFor();
      assert.equal(await cleo.locator('[data-testid=chat-input]').count(), 0);
      if (shots) await ana.screenshot({ path: `${shots}/chat-settings-desktop.png` });
      await assertAccessible(ana, 'chat settings, dark');
      await ana.locator('[data-testid=chat-reactions-only]').click();

      // The same menus fit a phone, upright and sideways, and pass axe in every scheme the Kit has.
      for (const [width, height] of [[390, 844], [844, 390]]) {
        await cleo.setViewportSize({ width, height });
        for (const scheme of ['dark', 'light'] as const) for (const contrast of ['standard', 'more', 'auto']) {
          await cleo.emulateMedia({ colorScheme: scheme, contrast: 'more' }); // the device asks for more; only the player's own choice of standard beats it
          await cleo.evaluate((c) => localStorage.setItem('bgc:settings', JSON.stringify({ contrast: c })), contrast);
          await cleo.reload();
          await cleo.locator('[data-testid=seat-view]').waitFor();
          await openDrawer(cleo);
          await cleo.locator('[data-testid=person-s2]').click();
          await assertAccessible(cleo, `seat options at ${width}, ${scheme}, contrast ${contrast}`);
          if (shots) await cleo.screenshot({ path: `${shots}/seat-options-${width}-${scheme}-${contrast}.png` });
          await cleo.locator('#tab-chat').click();
          await cleo.locator('[data-testid=chat-person]').last().click();
          await assertAccessible(cleo, `message options at ${width}, ${scheme}, contrast ${contrast}`);
          const small = await cleo.locator('.person-actions button, .person-name').evaluateAll((all) => all.map((el) => el.getBoundingClientRect()).filter((r) => r.width < 44 || r.height < 44 || r.right > innerWidth).length);
          assert.equal(small, 0, `every control is 44 px and on screen at ${width}`);
          if (shots) await cleo.screenshot({ path: `${shots}/message-options-${width}-${scheme}-${contrast}.png` });
        }
      }
      ben.close();
    } finally {
      await b.close();
    }
  });
});
