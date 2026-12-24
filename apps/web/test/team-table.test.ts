// A table of two teams on screen: who is on which side, a message to partners alone, and a team that wins as one.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdirSync, readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import type { Page } from 'playwright-core';
import { browser, createTable, join as sit, openDrawer, push, root, Seat, withStack } from '../../../checks/lib.ts';

const axeSource = readFileSync(createRequire(import.meta.url).resolve('axe-core/axe.min.js'), 'utf8');
const shots = process.env.SHOTS;
if (shots) mkdirSync(shots, { recursive: true });
const shot = async (page: Page, name: string) => void (shots && (await page.screenshot({ path: `${shots}/${name}.png` })));

async function clean(page: Page, where: string, label: string) {
  await page.evaluate(axeSource);
  const found = await page.evaluate(async (at) => (await (window as any).axe.run(document.querySelector(at), { runOnly: ['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa', 'wcag22aa'], resultTypes: ['violations'] })).violations.map((v: any) => `${v.id}: ${v.nodes.map((n: any) => n.target).join(' ')}`), where);
  assert.deepEqual(found, [], label);
  assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), `${label}: nothing is wider than the screen`);
}

test('a player writes to their team, sees the sides, and wins with their partner', async () => {
  await withStack(async (stack) => {
    const { linkToken } = await push(stack, `${root}/checks/fixtures/partners`);
    const { tableId, joinUrl } = await createTable(stack, linkToken, 4);
    const b = await browser();
    try {
      const page = await (await b.newContext({ viewport: { width: 390, height: 844 }, colorScheme: 'dark', bypassCSP: true })).newPage();
      await page.goto(joinUrl);
      await page.fill('input[name=nickname]', 'Ana');
      await page.click('[data-testid=join]');
      await page.locator('[data-testid=seat-view]').waitFor();
      const seats: Seat[] = [];
      for (const n of ['Ben', 'Cleo', 'Dev']) seats.push(new Seat(stack, tableId, (await sit(stack, tableId, n)).token));
      for (const s of seats) await s.connect();
      const [ben, cleo, dev] = seats;
      await page.locator('iframe[data-testid=game-frame]').waitFor();
      await openDrawer(page);
      assert.deepEqual(await page.locator('[data-testid^=team-]').allTextContents(), ['Red', 'Blue', 'Red', 'Blue']);
      await clean(page, '#table-drawer', 'the seats');
      await shot(page, 'seats-390');

      await page.locator('#tab-chat').click();
      const toTeam = page.locator('[data-testid=chat-to-team]');
      assert.equal(await toTeam.getAttribute('aria-pressed'), 'false', 'a message is for everyone until the player says otherwise');
      await toTeam.focus();
      await page.keyboard.press('Space');
      const heard = cleo.next((m) => m.t === 'chat');
      await page.fill('[data-testid=chat-input]', 'the blue one is bluffing');
      await page.keyboard.press('Enter');
      assert.equal(((await heard) as any).message.team, 'Red');
      const open = page.locator('[data-testid=chat-message]', { hasText: 'good luck' });
      ben.send({ t: 'chat', text: 'good luck', clientMessageId: 'ben-1' });
      await open.waitFor();
      assert.equal(await page.locator('[data-testid=chat-message]', { hasText: 'bluffing' }).locator('[data-testid=chat-message-team]').textContent(), 'Red only');
      assert.equal(await open.locator('[data-testid=chat-message-team]').count(), 0);
      for (const rival of [ben, dev]) assert.ok(!rival.raw.some((r) => r.includes('bluffing')));
      for (const [width, height] of [[390, 844], [844, 390], [1440, 900]]) {
        await page.setViewportSize({ width, height });
        for (const colorScheme of ['dark', 'light'] as const) {
          await page.emulateMedia({ colorScheme });
          await clean(page, '#table-drawer', `chat at ${width}, ${colorScheme}`);
          await shot(page, `chat-${width}-${colorScheme}`);
        }
      }
      assert.ok((await toTeam.boundingBox())!.height >= 44);

      // Ana's page passes, her partner rolls, and Blue scores nothing: Red wins.
      const frame = page.frameLocator('iframe[data-testid=game-frame]');
      await page.setViewportSize({ width: 390, height: 844 });
      await page.keyboard.press('Escape');
      await page.locator('#table-drawer[data-open="true"]').waitFor({ state: 'hidden' });
      for (let i = 0; i < 12; i++) {
        if (i % 4 === 0) {
          await frame.locator('button[data-move-index="1"]').click();
          const confirm = page.locator('[data-testid=confirm-move]:enabled');
          await confirm.waitFor();
          await confirm.dispatchEvent('click');
        } else {
          const s = seats[(i % 4) - 1];
          await s.frameAtLeast(i);
          s.send({ t: 'move', move: { type: i % 4 === 2 ? 'roll' : 'pass' }, clientMoveId: `m${i}` });
        }
        await ben.frameAtLeast(i + 1);
      }
      await page.locator('[data-testid=post-game-summary]').waitFor();
      assert.equal(await page.locator('#summary-title').textContent(), 'Red wins!');
      assert.equal(await page.locator('[data-testid=standing-s2]').getAttribute('data-rank'), '1');
      assert.equal(await page.locator('[data-testid=standing-s1]').getAttribute('data-rank'), '2');
      await clean(page, '[data-testid=post-game-summary]', 'the result');
      await shot(page, 'result-390');

      // Still set to the team, so what the player writes next is refused, never sent to everyone.
      await page.locator('[data-testid=summary-close]').click();
      await openDrawer(page);
      await page.locator('#tab-chat').click();
      await page.fill('[data-testid=chat-input]', 'told you so');
      await page.keyboard.press('Enter');
      await page.locator('[data-testid=chat-error]').waitFor();
      assert.equal(await page.inputValue('[data-testid=chat-input]'), 'told you so');
      assert.ok(!dev.raw.some((r) => r.includes('told you so')));
      await shot(page, 'refused-390');
      for (const s of seats) s.close();
    } finally {
      await b.close();
    }
  });
});
