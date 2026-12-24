// The players' figures at real tables: one at every seat, clear of the cards you can read, the squares, the scores and the names, on a
// phone held either way and on a wide screen.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { join } from 'node:path';
import { browser, createTable, join as sit, push, root, withStack } from '../../../checks/lib.ts';

const SIZES = [['a phone', 390, 844], ['a phone on its side', 844, 390], ['a wide screen', 1440, 900]] as const;
const TABLES = [['hearts', 4], ['hex', 2], ['terraces', 2], ['terraces', 4], ['reversi', 2]] as const;
const LONG = 'Wilhelmina Featherston';

test('every seat has its figure, and none covers what a player reads', { timeout: 180_000 }, async () => {
  await withStack(async (stack) => {
    const games = [...new Set(TABLES.map(([g]) => g))];
    const links = Object.fromEntries(await Promise.all(games.map(async (game) => [game, (await push(stack, join(root, 'packages/games', game))).linkToken])));
    const b = await browser();
    try {
      await Promise.all(TABLES.map(async ([game, seats]) => {
        await Promise.all(SIZES.map(async ([where, width, height]) => {
          const what = `${game} for ${seats} on ${where}`;
          // Seat 2 is another person with a long name; the rest are bots.
          const { tableId, joinUrl } = await createTable(stack, links[game], seats, Array.from({ length: seats - 2 }, (_, i) => i + 2));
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
        }));
      }));
    } finally {
      await b.close();
    }
  });
});
