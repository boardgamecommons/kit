// What a player sees when a table is missing, withdrawn or over: the message in full, a way on, and nothing in the way (#162).
import assert from 'node:assert/strict';
import { test } from 'node:test';
import type { Page } from 'playwright-core';
import { Seat, api, browser, createTable, join, push, root, withStack } from '../../../checks/lib.ts';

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
