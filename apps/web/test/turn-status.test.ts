// What to do next can be read in full on a phone, in the place of a Confirm with nothing to confirm yet, and is said once.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import type { Page } from 'playwright-core';
import { Seat, browser, createTable, drawn, join, openDrawer, push, root, waitYourTurn, withStack } from '../../../checks/lib.ts';
import { splitStatus } from '../src/turn-status.ts';

test('a status splits into whose turn it is and what to do, and keeps every word', () => {
  const mine = (status: string) => splitStatus(status, true, null);
  assert.deepEqual(mine('Your turn: join top to bottom (move 1).'), { name: '', turn: 'Your turn', note: 'Join top to bottom (move 1).', whole: 'Your turn: join top to bottom (move 1).' });
  assert.equal(mine('They passed. Your turn: place a black stone.').note, 'They passed. Place a black stone.');
  assert.equal(mine('Tap the dead stones, then agree.').note, 'Tap the dead stones, then agree.', 'a game that does not say whose turn it is');
  assert.equal(mine('Your turn · confirm move').note, 'Confirm move');
  assert.equal(mine('Your turn').note, '');
  assert.deepEqual(splitStatus('You have no move. Kim plays again…', false, 'Kim'), { name: 'Kim', turn: '’s turn', note: 'You have no move. Kim plays again…', whole: 'You have no move. Kim plays again…' });
  assert.equal(splitStatus('Waiting for the others to choose their pass…', false, null).turn, 'Waiting');
});

/** What is on the page, what is cut off, and what a screen reader finds. */
const shows = (page: Page) => page.evaluate(() => {
  const at = (s: string) => document.querySelector<HTMLElement>(s)!;
  const [pill, name, note, confirm, header] = [at('[data-testid=seated] .banner-text'), document.querySelector<HTMLElement>('.turn-name'), at('[data-testid=turn-note]'), at('[data-testid=confirm-move]'), at('header.top')];
  return {
    pill: pill.querySelector('[aria-hidden]')!.textContent,
    note: getComputedStyle(note).visibility === 'visible' ? note.textContent : null,
    confirm: getComputedStyle(confirm).opacity === '1' ? confirm.getAttribute('aria-label') : null,
    cut: [pill, note, ...(name && !name.textContent!.includes(' ') ? [name] : [])].some((el) => el.scrollHeight > el.clientHeight || el.scrollWidth > el.clientWidth) || header.scrollWidth > header.clientWidth,
  };
});
const heightOf = (page: Page, what: string) => page.locator(what).evaluate((el) => el.getBoundingClientRect().height);
const dock = (page: Page) => heightOf(page, '.table > .actionbar');

test('on a phone the bar under the table says what to do until there is a move to confirm, and never changes height', async () => {
  await withStack(async (stack) => {
    const b = await browser();
    try {
      for (const [game, seats, note, label] of [['hex', 2, /^Join .+ \(move \d+\)\.$/, /^Place /], ['hearts', 4, /^Choose 3 cards to pass left\.$/, /^Pass 3 /]] as const) {
        const { linkToken } = await push(stack, `${root}/packages/games/${game}`);
        for (const [width, text, turnSeconds, kimName] of [[360, 100, null, 'Kim'], [360, 200, 86_400, 'Kim'], [360, 200, 86_400, 'Bartholomew Wigglesworth'], [320, 100, 86_400, 'Kim']] as const) {
          const where = `${game}, ${width} wide, text ${text}%, with ${kimName}`;
          const { tableId, joinUrl } = await createTable(stack, linkToken, seats, seats === 4 ? [2, 3] : [], turnSeconds ? { turnSeconds } : {});
          const ctx = await b.newContext({ viewport: { width, height: 740 }, isMobile: true, hasTouch: true });
          const page = await ctx.newPage();
          await page.addInitScript((text) => localStorage.setItem('bgc:settings', JSON.stringify({ text, motion: 'off' })), text);
          await page.goto(joinUrl);
          await page.locator('input[name=nickname]').fill('Sam');
          await page.locator('[data-testid=join]').click();
          await page.locator('[data-testid=waiting-lobby]').waitFor();
          const kim = new Seat(stack, tableId, (await join(stack, tableId, kimName)).token);
          const first = await kim.connect();
          await page.locator('[data-testid=turn-note]:not(:empty)').waitFor();
          if (game === 'hex' && first.legalMoves.length) kim.send({ t: 'move', move: first.legalMoves[0], clientMoveId: 'k' });
          await waitYourTurn(page);
          await page.waitForFunction(() => !document.querySelector('[data-testid=turn-note]')?.textContent?.startsWith('Waiting'));

          const asked = await shows(page);
          assert.match(asked.note ?? '', note, where);
          assert.deepEqual({ ...asked, note: null }, { pill: 'Your turn', note: null, confirm: null, cut: false }, where);
          assert.match(await page.getByRole('heading', { level: 1 }).ariaSnapshot(), /heading "Your turn: (join|choose)/, `${where}: the whole status, once`);
          assert.ok(!(await page.locator('.table > .actionbar').ariaSnapshot()).includes(asked.note!), `${where}: the bar does not say it again`);
          const height = await dock(page);
          const header = await heightOf(page, 'header.top');

          const board = page.frameLocator('iframe[data-testid=game-frame]').locator('[data-move-index]');
          for (let i = 0; i < 3 && await page.locator('[data-testid=confirm-move]').isDisabled(); i++) {
            await board.first().dispatchEvent('click');
            await page.waitForTimeout(200);
          }
          const staged = await shows(page);
          assert.equal(staged.note, null, `${where}: Confirm takes its place`);
          assert.match(staged.confirm ?? '', label, where);
          assert.equal(await dock(page), height, `${where}: staged`);

          await page.locator('[data-testid=confirm-move]').click();
          await page.locator('[data-testid=seat-view][data-your-turn=false]').waitFor();
          await page.locator('[data-testid=turn-note]').filter({ hasText: 'Waiting for' }).waitFor();
          const waiting = await shows(page);
          assert.deepEqual({ ...waiting, note: null }, { pill: `${kimName}’s turn`, note: null, confirm: null, cut: false }, where);
          assert.equal(await dock(page), height, `${where}: ${kimName}'s turn`);
          assert.ok(await heightOf(page, 'header.top') - header <= 12, `${where}: a long name takes a second line at most`);
          kim.close();
          await ctx.close();
        }
      }
    } finally {
      await b.close();
    }
  });
});

test('on a phone Display is in Settings, and chat keeps its box and the newest message above the keyboard', async () => {
  await withStack(async (stack) => {
    const { linkToken } = await push(stack, `${root}/packages/games/hex`);
    const { tableId, joinUrl } = await createTable(stack, linkToken, 2);
    const b = await browser();
    try {
      const ctx = await b.newContext({ viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true });
      const page = await ctx.newPage();
      await page.goto(joinUrl);
      await page.locator('input[name=nickname]').fill('Sam');
      await page.locator('[data-testid=join]').click();
      await page.locator('[data-testid=waiting-lobby]').waitFor();
      const kim = new Seat(stack, tableId, (await join(stack, tableId, 'Kim')).token);
      await kim.connect();
      await page.locator('[data-testid=turn-note]:not(:empty)').waitFor();
      assert.match(await page.locator('meta[name=viewport]').getAttribute('content') ?? '', /interactive-widget=resizes-content/);
      assert.equal(await page.getByRole('banner').count(), 1, 'the shell is the whole page here');

      assert.equal(await page.getByRole('button', { name: 'Table tools' }).count(), 0, 'no menu for one thing');
      const settings = page.locator('.settings summary');
      await settings.click();
      await page.getByRole('button', { name: 'Display', exact: true }).click();
      const display = page.frameLocator('iframe[data-testid=game-frame]').getByRole('dialog', { name: 'Display' });
      await display.waitFor();
      assert.equal(await page.locator('.settings[open]').count(), 0, 'Settings makes way');
      await display.getByRole('button', { name: 'Close display' }).click();
      await page.waitForFunction(() => document.activeElement?.matches('.settings summary'));

      for (const [i, text] of ['Hello', 'Ready when you are', 'Good luck'].entries()) kim.send({ t: 'chat', text, clientMessageId: `c${i}` });
      await openDrawer(page);
      await page.locator('[data-testid=tab-chat]').click();
      await page.getByText('Good luck').waitFor();
      for (const [width, height, typing] of [[390, 508, false], [390, 508, true], [360, 400, true], [844, 390, false], [844, 390, true]] as const) {
        await page.setViewportSize({ width: 390, height: 844 });
        // Two turns of the phone between two frames are none at all to the page, and on a busy machine these were.
        await drawn(page);
        if (typing) await page.locator('#chat-input').focus();
        else await page.locator('[data-testid=tab-chat]').focus();
        await page.setViewportSize({ width, height });
        await drawn(page);
        const seen = await page.evaluate(() => {
          const box = (s: string) => [...document.querySelectorAll(s)].at(-1)!.getBoundingClientRect();
          const [side, input, last, feed, foot] = ['#table-drawer', '#chat-input', '.chat-msg', '#chat-feed', '.chat-footer'].map(box);
          return { input: input.top >= side.top && input.bottom <= Math.min(side.bottom, innerHeight), last: last.top >= Math.max(side.top, feed.top) - 1 && last.bottom <= Math.min(feed.bottom, foot.top) + 1, immersive: document.documentElement.classList.contains('immersive') };
        });
        const where = `${width}x${height}${typing ? ', typing' : ''}`;
        assert.equal(seen.input, true, `${where}: the message box`);
        if (width < 480 || typing) assert.equal(seen.last, true, `${where}: the newest message`);
        assert.equal(seen.immersive, true, `${where}: the table still fits its window`);
      }
      kim.close();
    } finally {
      await b.close();
    }
  });
});
