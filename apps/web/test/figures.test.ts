// The players' figures at real tables: one at every seat, clear of the cards you can read, the squares, the scores and the names, on a
// phone held either way and on a wide screen.
import { selectPart } from '../../../scripts/test-parts.ts';
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { join } from 'node:path';
import { browser, createTable, join as sit, push, root, withStack } from '../../../checks/lib.ts';

const part = selectPart(import.meta.filename);

const SIZES = [['a phone', 390, 844], ['a phone on its side', 844, 390], ['a wide screen', 1440, 900]] as const;
const TABLES = [['hearts', 4], ['hex', 2], ['terraces', 2], ['terraces', 4], ['reversi', 2], ['xiangqi', 2], ['shogi', 2], ['draughts', 2], ['backgammon', 2], ['spades', 4], ['cribbage', 2], ['cribbage', 3], ['cribbage', 4], ['euchre', 4], ['five-hundred', 3], ['five-hundred', 4], ['crokinole', 2], ['crokinole', 4], ['dominoes', 2], ['dominoes', 3], ['dominoes', 4], ['oh-hell', 5], ['oh-hell', 6], ['oh-hell', 7], ['bridge', 4], ['gin-rummy', 2]] as const;
const LONG = 'Wilhelmina Featherston';

const GAMES = [...new Set(TABLES.map(([g]) => g))].filter((game) => part(game));
const EACH = 120_000;

// One game after another, each with its own limit: all of them at once is some 60 pages, and every new game would slow the rest.
if (GAMES.length) test('every seat has its figure, and none covers what a player reads', { timeout: (GAMES.length + 1) * EACH }, async (t) => {
  await withStack(async (stack) => {
    const b = await browser();
    try {
      for (const game of GAMES) await t.test(game, { timeout: EACH }, async () => {
        const { linkToken } = await push(stack, join(root, 'packages/games', game));
        await Promise.all(TABLES.filter(([g]) => g === game).flatMap(([, seats]) => SIZES.map(async ([where, width, height]) => {
          const what = `${game} for ${seats} on ${where}`;
          // Seat 2 is another person with a long name; the rest are bots.
          const { tableId, joinUrl } = await createTable(stack, linkToken, seats, Array.from({ length: seats - 2 }, (_, i) => i + 2));
          const page = await b.newPage({ viewport: { width, height } });
          await page.goto(joinUrl);
          await page.locator('input[name=nickname]').fill('Priya');
          await page.keyboard.press('Enter');
          await page.locator('[data-testid=seat-view]').waitFor();
          await sit(stack, tableId, LONG);
          const table = page.frameLocator('iframe');
          await table.locator('.figure svg').nth(seats - 1).waitFor();
          await table.locator('.mirror-target').first().waitFor();
          const covered = await table.locator('.stage').evaluate((stage) => {
            const parts = 'path, circle, ellipse, rect';
            const out: string[] = [];
            for (const f of stage.querySelectorAll<HTMLElement>('.figure')) {
              const drawn = [...f.querySelectorAll<SVGElement>(parts)].filter((e) => !e.closest('defs, .drop, [data-sign], .ring, .talk') && e.checkVisibility()).map((e) => e.getBoundingClientRect()).filter((r) => r.width);
              const [l, t] = [Math.min(...drawn.map((r) => r.left)), Math.min(...drawn.map((r) => r.top))];
              const [r, d] = [Math.max(...drawn.map((r) => r.right)), Math.max(...drawn.map((r) => r.bottom))];
              for (const e of stage.querySelectorAll<HTMLElement>('.label, .mirror-target')) {
                const box = e.getBoundingClientRect();
                const [w, h] = [Math.min(r, box.right) - Math.max(l, box.left), Math.min(d, box.bottom) - Math.max(t, box.top)];
                // A line's box is taller than its letters, and a hexagon's box is wider than its sides, so a graze is not a cover.
                if (box.width && w > 3 && h > 3) out.push(`${f.dataset.figure} covers "${e.textContent || e.getAttribute('aria-label')}" by ${Math.round(w)}×${Math.round(h)}`);
              }
            }
            return out;
          });
          assert.deepEqual(covered, [], what);
          assert.equal(await table.locator('.figure').count(), seats, what);
          assert.equal(await table.locator('.figure .key').count(), seats - 2, `${what}: only bots have a key`);
          if (game === 'terraces') {
            const name = table.locator('.label', { hasText: '■' });
            assert.equal(await name.textContent(), `■ ${LONG}`, what);
            // Words are in the machine's own font, so a narrow plate is only held to the letters that fit in a wide one.
            const start = width > 1000 ? '■ Wilhel' : '■ Wi';
            const cut = await name.evaluate((e, n) => {
              const letters = document.createRange();
              letters.setStart(e.firstChild!, 0);
              letters.setEnd(e.firstChild!, n);
              return letters.getBoundingClientRect().right > e.getBoundingClientRect().right;
            }, start.length);
            assert.ok(!cut, `${what}: a long name still shows ${start}`);
          }
          await page.close();
        })));
      });
    } finally {
      await b.close();
    }
  });
});

if (part('lobby')) test('the lobby and the seat list show the same figures as the game, and none at an open seat', { timeout: 90_000 }, async () => {
  await withStack(async (stack) => {
    const { linkToken } = await push(stack, join(root, 'packages/games/hearts'));
    const { tableId, joinUrl } = await createTable(stack, linkToken, 4, [2, 3]);
    const b = await browser();
    try {
      const page = await b.newPage({ viewport: { width: 390, height: 844 } });
      await page.goto(joinUrl);
      await page.locator('input[name=nickname]').fill('Priya');
      await page.keyboard.press('Enter');
      const lobby = page.locator('[data-testid=waiting-lobby]');
      await lobby.locator('.seat-figure svg').nth(2).waitFor();
      assert.equal(await lobby.locator('.lobby-seat.open .seat-figure').count(), 0, 'nobody sits at the open seat');
      assert.equal(await lobby.locator('.seat-figure .key').count(), 2, 'only the bots have a key');
      await sit(stack, tableId, LONG);
      const board = page.frameLocator('iframe').locator('.figure');
      await board.nth(3).waitFor();
      await page.locator('[aria-controls=table-drawer]').click();
      const seats = page.locator('[data-testid=seat] .seat-figure');
      await seats.nth(3).locator('svg').waitFor();
      const ids = (e: Element[]) => e.map((x) => (x as HTMLElement).dataset.figure).sort();
      assert.deepEqual(await seats.evaluateAll(ids), await board.evaluateAll(ids));
    } finally {
      await b.close();
    }
  });
});

if (part('lobby')) test('a player changes their own figure, everyone at the table sees it, and the browser keeps it for the next table', { timeout: 110_000 }, async () => {
  await withStack(async (stack) => {
    const { linkToken } = await push(stack, join(root, 'packages/games/hearts'));
    const first = await createTable(stack, linkToken, 4, [2, 3]);
    const next = await createTable(stack, linkToken, 4, [2, 3]);
    const b = await browser();
    try {
      const mine = await b.newContext({ viewport: { width: 390, height: 844 } });
      const theirs = await b.newContext({ viewport: { width: 390, height: 844 } });
      const join = async (context: typeof mine, url: string, name: string) => {
        const page = await context.newPage();
        await page.goto(url);
        await page.locator('input[name=nickname]').fill(name);
        await page.keyboard.press('Enter');
        return page;
      };
      const page = await join(mine, first.joinUrl, 'Priya');
      const lobby = page.locator('[data-testid=waiting-lobby]');
      await lobby.locator('[data-testid=change-figure]').click();
      assert.equal(await lobby.locator('.figure-choice [aria-pressed]').count(), 12);
      await lobby.locator('[data-testid=figure-inky]').click();
      await lobby.locator('.lobby-seat .seat-figure[data-figure=inky]').waitFor();

      const other = await join(theirs, first.joinUrl, 'Sam');
      await other.frameLocator('iframe').locator('.figure[data-figure=inky]').waitFor();
      await page.locator('[aria-controls=table-drawer]').click();
      assert.equal(await page.locator('[data-testid=change-figure]').count(), 1, 'only your own seat can be changed');
      await page.locator('[data-testid=change-figure]').click();
      // Trying them all is more changes than a table takes at once: the last is the one that counts.
      for (const id of ['penny', 'deuce', 'dogear', 'sleeper', 'sidestep', 'vigil', 'dash', 'latch', 'mica']) await page.locator(`[data-testid=figure-${id}]`).click();
      assert.equal(await page.locator('.figure-choice [aria-pressed=true]').getAttribute('data-testid'), 'figure-mica');
      await other.frameLocator('iframe').locator('.figure[data-figure=mica]').waitFor();
      assert.equal(await other.frameLocator('iframe').locator('.figure[data-figure=inky]').count(), 0);

      const again = await join(mine, next.joinUrl, 'Priya');
      await again.locator('[data-testid=waiting-lobby] .lobby-seat .seat-figure[data-figure=mica]').waitFor();

      // A rematch hands over a seat without asking for a figure, so the page tells the table on arrival.
      const rematch = await createTable(stack, linkToken, 4, [2, 3]);
      const { token } = await sit(stack, rematch.tableId, 'Priya');
      await again.evaluate(([id, t]) => {
        const seats = JSON.parse(localStorage.getItem('bgc:seats')!);
        localStorage.setItem('bgc:seats', JSON.stringify({ ...seats, [id]: { token: t, nickname: 'Priya', gameName: 'Hearts' } }));
      }, [rematch.tableId, token]);
      await again.goto(rematch.joinUrl);
      await again.locator('[data-testid=waiting-lobby] .lobby-seat .seat-figure[data-figure=mica]').waitFor();
    } finally {
      await b.close();
    }
  });
});
