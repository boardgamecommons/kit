// What a player sees when a table is missing, withdrawn or over: the message in full, a way on, and nothing in the way (#162).
import assert from 'node:assert/strict';
import { test } from 'node:test';
import type { Page } from 'playwright-core';
import { Seat, api, browser, createTable, join, push, root, waitYourTurn, withStack } from '../../../checks/lib.ts';

const SIZES = [{ width: 320, height: 640 }, { width: 390, height: 844 }, { width: 667, height: 375 }, { width: 844, height: 390 }, { width: 1440, height: 900 }];

/** A site around the shell puts its own link first in the header, as the Platform does. */
const addBackLink = (page: Page, width: number) => page.evaluate((label) => {
  const link = Object.assign(document.createElement('a'), { href: '/', textContent: label });
  link.style.cssText = 'order: -1; flex: none; white-space: nowrap; font-size: 14px; font-weight: 600; padding: 0 12px';
  document.querySelector('header.top')!.append(link);
}, width < 480 ? '←' : '← Back to Commons');

/** The header's controls that are cut off or squeezed, by name. */
const cutOff = (page: Page) => page.evaluate(() => [...document.querySelectorAll<HTMLElement>('header.top :is(button, a, summary)')]
  .filter((el) => el.checkVisibility())
  .filter((el) => { const r = el.getBoundingClientRect(); return r.left < 0 || r.right > innerWidth || r.width < 44 || r.height < 44; })
  .map((el) => el.getAttribute('aria-label') ?? el.textContent));

test('a missing table, a withdrawn one and a finished one each leave the player a way on', async () => {
  await withStack(async (stack) => {
    const { linkToken, versionId } = await push(stack, `${root}/packages/games/hex`);
    const over = await createTable(stack, linkToken, 2);
    const live = await createTable(stack, linkToken, 2);
    const [won, playing] = [await join(stack, over.tableId, 'Sam'), await join(stack, live.tableId, 'Sam')];
    const seats = [new Seat(stack, over.tableId, won.token), new Seat(stack, over.tableId, (await join(stack, over.tableId, 'Kim')).token)];
    await join(stack, live.tableId, 'Kim');
    let frames = await Promise.all(seats.map((s) => s.connect()));
    for (let i = 0; !frames[0].outcome; i++) {
      assert.ok(i < 200, 'the match ended');
      const at = frames.findIndex((f) => f.legalMoves.length > 0);
      seats[at].send({ t: 'move', move: frames[at].legalMoves[0], clientMoveId: `m${i}` });
      frames = await Promise.all(seats.map((s) => s.frameAtLeast(i + 1)));
    }
    for (const s of seats) s.close();

    const b = await browser();
    try {
      const ctx = await b.newContext();
      const page = await ctx.newPage();
      await page.addInitScript((kept) => localStorage.setItem('bgc:seats', kept), JSON.stringify({
        [over.tableId]: { token: won.token, nickname: 'Sam', game: 'Hex' }, [live.tableId]: { token: playing.token, nickname: 'Sam', game: 'Hex' },
      }));

      await page.goto(over.joinUrl);
      const summary = page.locator('[data-testid=post-game-summary]');
      await summary.waitFor();
      for (const size of SIZES) {
        await page.setViewportSize(size);
        await page.reload();
        await summary.waitFor();
        await addBackLink(page, size.width);
        assert.deepEqual(await cutOff(page), [], `over, ${size.width} wide`);
        await page.keyboard.press('Escape');
        await page.locator('[data-testid=view-summary]').waitFor();
        assert.deepEqual(await cutOff(page), [], `over, summary closed, ${size.width} wide`);
      }

      // The host deletes a table nobody has moved at for months, and tells whoever still has it open.
      await page.addInitScript(() => {
        const opened: WebSocket[] = [];
        window.WebSocket = class extends WebSocket {
          constructor(...from: ConstructorParameters<typeof WebSocket>) {
            super(...from);
            opened.push(this);
          }
        };
        Object.assign(window, { hostSays: (data: string) => opened.at(-1)!.dispatchEvent(new MessageEvent('message', { data })) });
      });
      await page.goto(live.joinUrl);
      await page.locator('[data-testid=confirm-move]').waitFor();
      const closed = page.locator('[data-testid=table-closed]');
      const deleted = 'This table was deleted after a long time without a move.';
      await page.evaluate((data) => (window as unknown as { hostSays(data: string): void }).hostSays(data), JSON.stringify({ t: 'revoked', reason: deleted }));
      await closed.getByRole('heading', { name: 'This table is closed' }).waitFor();
      assert.ok(await closed.getByText(deleted).isVisible(), 'a deleted table gives its reason');
      assert.equal(await page.getByText(/withdrawn/i).count(), 0, 'and is not called withdrawn');

      await page.goto(live.joinUrl);
      await page.locator('[data-testid=confirm-move]').waitFor();
      await api(stack, 'POST', `/api/v1/versions/${encodeURIComponent(versionId)}/revoke`, { reason: 'A newer version is out, with the swap rule fixed.' });
      for (const when of ['while it is open', 'when it is opened again']) {
        await closed.getByRole('heading', { name: 'This game was withdrawn' }).waitFor();
        await closed.getByText('A newer version is out, with the swap rule fixed.').waitFor();
        assert.ok(await closed.getByRole('link', { name: 'Your turn queue' }).isVisible(), when);
        assert.equal(await page.locator('[data-testid=confirm-move], [data-testid=undo]').count(), 0, `no move is offered ${when}`);
        await page.reload();
      }

      await page.goto(`${stack.shellUrl}/t/${'0'.repeat(32)}`);
      await page.locator('[data-testid=table-load-error]').getByText('No such table.').waitFor();
      assert.equal(await page.locator('[data-testid=arrival]').count(), 0, 'no seat is offered at a table that is not there');
    } finally {
      await b.close();
    }
  });
});

test('whose turn it is can be read on a phone held sideways and on an upright tablet', async () => {
  await withStack(async (stack) => {
    const b = await browser();
    try {
      for (const [game, seats] of [['hearts', 4], ['hex', 2]] as const) {
        const { linkToken } = await push(stack, `${root}/packages/games/${game}`);
        const { joinUrl } = await createTable(stack, linkToken, seats, Array.from({ length: seats - 1 }, (_, i) => i + 1));
        const page = await (await b.newContext({ viewport: { width: 844, height: 390 } })).newPage();
        await page.goto(joinUrl);
        await page.locator('input[name=nickname]').fill('Sam');
        await page.locator('[data-testid=join]').click();
        await waitYourTurn(page);
        // The site's link is its arrow alone at these widths, as the Kit's own controls are their icons.
        await addBackLink(page, 320);
        for (const [width, height, text = 100] of [
          [844, 390], [740, 360], [720, 1024], [768, 1024], [820, 1180], [900, 1200], [960, 1200], [1024, 768], [1180, 820], [1200, 800],
          [844, 390, 200], [640, 900, 200], [720, 1024, 200], [768, 1024, 200], [900, 1200, 200], [1024, 768, 200], [1440, 900, 200],
        ]) {
          await page.setViewportSize({ width, height });
          if (text !== 100) {
            await page.evaluate((text) => localStorage.setItem('bgc:settings', JSON.stringify({ text, motion: 'off' })), text);
            await page.reload();
            await waitYourTurn(page);
            await addBackLink(page, 320);
          }
          await page.waitForTimeout(200);
          if (process.env.SHOTS) await page.screenshot({ path: `${process.env.SHOTS}/status-${game}-${width}-${text}.png` });
          const status = await page.locator('[data-testid=seated]').evaluate((h) => {
            const text = h.querySelector<HTMLElement>('.banner-text')!;
            const words = [...(text.querySelector('[aria-hidden]') ?? text).textContent!.matchAll(/\S+/g)].map((w) => {
              const range = document.createRange();
              const node = document.createTreeWalker(text, NodeFilter.SHOW_TEXT).nextNode()!;
              range.setStart(node, w.index);
              range.setEnd(node, w.index + w[0].length);
              return range.getClientRects().length;
            });
            const box = h.getBoundingClientRect();
            const next = h.nextElementSibling!.getBoundingClientRect();
            const lines = Math.round(text.getBoundingClientRect().height / parseFloat(getComputedStyle(text).lineHeight));
            const note = document.querySelector<HTMLElement>('.turn-note');
            return { broken: words.filter((n) => n > 1).length, hidden: text.scrollHeight - text.clientHeight + (note ? note.scrollHeight - note.clientHeight : 0), tall: lines > 2, over: Math.max(0, box.right - next.left, ...[...h.children].map((c) => c.getBoundingClientRect().right - box.right)) };
          });
          assert.deepEqual(status, { broken: 0, hidden: 0, tall: false, over: 0 }, `${game}, ${width} wide, text ${text}%`);
          assert.deepEqual(await cutOff(page), [], `${game}, ${width} wide`);
        }
        await page.close();
      }
    } finally {
      await b.close();
    }
  });
});
