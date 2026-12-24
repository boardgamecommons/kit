// Dominoes played by tapping and by keyboard, at three sizes, on both renderers, dark, light and in high contrast: every kind of move there is,
// until each table has been dealt a second hand.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdirSync, readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import type { Locator } from 'playwright-core';
import { browser, confirmMove, createTable, push, root, withStack } from '../../../checks/lib.ts';

const axeSource = readFileSync(createRequire(import.meta.url).resolve('axe-core/axe.min.js'), 'utf8');
const shots = process.env.SHOTS;
if (shots) mkdirSync(shots, { recursive: true });

const TABLES = [
  { name: 'phone-tap', size: [390, 844], seats: 2, by: 'tap', look: { graphics: 'compatibility' }, options: {}, needs: ['play', 'end', 'draw', 'deal'] },
  { name: 'phone-keys-contrast', size: [390, 844], seats: 2, by: 'keys', look: { graphics: 'standard', contrast: 'more' }, light: true, options: {}, needs: ['play', 'end', 'draw', 'deal'] },
  { name: 'sideways-tap', size: [844, 390], seats: 3, by: 'tap', look: { graphics: 'standard' }, light: true, options: { rules: 'block' }, needs: ['play', 'pass', 'deal'] },
  { name: 'wide-keys', size: [1440, 900], seats: 4, by: 'keys', look: { graphics: 'compatibility', contrast: 'more' }, options: { rules: 'fives', pairs: true }, needs: ['play', 'deal'] },
] as const;

test('every kind of move is made by tapping and by keyboard, at every size', { timeout: 300_000 }, () =>
  withStack(async (stack) => {
    const { linkToken } = await push(stack, `${root}/packages/games/dominoes`);
    const b = await browser();
    try {
      await Promise.all(TABLES.map(async (t) => {
        const [width, height] = t.size;
        const phone = height < 850 && width < 900;
        const page = await (await b.newContext({ viewport: { width, height }, hasTouch: phone, isMobile: phone, colorScheme: 'light' in t ? 'light' : 'dark', bypassCSP: true })).newPage();
        const errors: string[] = [];
        page.on('pageerror', (e) => errors.push(String(e)));
        await page.addInitScript((s) => { try { localStorage.setItem('bgc:settings', s); } catch {} }, JSON.stringify(t.look));
        const { joinUrl } = await createTable(stack, linkToken, t.seats, Array.from({ length: t.seats - 1 }, (_, i) => i + 1), { options: t.options });
        await page.goto(joinUrl);
        await page.fill('input[name=nickname]', 'Ana');
        await page.click('[data-testid=join]');
        const table = page.frameLocator('iframe[data-testid=game-frame]');
        const seq = async () => Number(await page.locator('[data-testid=seat-view]').getAttribute('data-seq'));
        /** Chooses something, and waits until the table shows it chosen. */
        const choose = async (what: Locator) => {
          if (t.by === 'tap') await (phone ? what.tap() : what.click());
          else {
            await what.focus();
            await page.keyboard.press('Enter');
          }
        };
        const play = async (what: Locator) => {
          await choose(what);
          await what.and(table.locator('[aria-pressed=true]')).waitFor();
          if (t.by === 'tap') return confirmMove(page);
          await page.keyboard.press('Enter');
        };
        const made = new Set<string>();
        for (let turn = 0; turn < 60 && !t.needs.every((n) => made.has(n)); turn++) {
          await table.locator('.mirror [data-move-index]').first().waitFor();
          const at = await seq();
          const [draw, pass, next, tiles] = [table.getByRole('button', { name: /^Boneyard/ }), table.getByRole('button', { name: 'Pass', exact: true }), table.getByRole('button', { name: 'Deal the next hand' }), table.locator('.mirror [data-tile][data-move-index]')];
          if (turn === 0 || await next.count()) {
            const frame = page.frames().find((f) => f !== page.mainFrame())!;
            await frame.evaluate(axeSource);
            const found = await frame.evaluate(async () => (await (window as any).axe.run(document, { runOnly: ['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa', 'wcag22aa'], resultTypes: ['violations'] })).violations.map((v: any) => `${v.id}: ${v.nodes.map((n: any) => n.target).join(' ')}`));
            assert.deepEqual(found, [], `${t.name}, turn ${turn}`);
          }
          if (await next.count()) {
            if (shots) await page.screenshot({ path: `${shots}/${t.name}-count.png` });
            await play(next);
            made.add('deal');
          } else if (await tiles.count()) {
            // One that fits both ends is worth trying first. Choosing a tile only shows where it may go.
            const all = await tiles.evaluateAll((els) => els.map((e) => ({ tile: (e as HTMLElement).dataset.tile!, both: (e as HTMLElement).dataset.both !== undefined })));
            const tile = table.locator(`[data-tile="${(all.find((x) => x.both) ?? all[0]).tile}"]`);
            if (all.some((x) => x.both)) {
              await choose(tile);
              await table.locator('[data-end=right]').waitFor();
              await play(table.locator('[data-end=right]'));
              made.add('end');
            } else {
              await play(tile);
              made.add('play');
            }
            if (turn === 3 && shots) await page.screenshot({ path: `${shots}/${t.name}.png` });
          } else {
            const passing = await pass.count();
            await play(passing ? pass : draw);
            made.add(passing ? 'pass' : 'draw');
          }
          await page.waitForFunction((n) => Number(document.querySelector('[data-testid=seat-view]')!.getAttribute('data-seq')) > n, at).catch(() => assert.fail(`${t.name}, turn ${turn}: nothing was played after ${[...made].at(-1)}`));
        }
        for (const n of t.needs) assert.ok(made.has(n), `${t.name} never came to ${n}: ${[...made].join(', ')}`);
        assert.deepEqual(errors, [], t.name);
      }));
    } finally {
      await b.close();
    }
  }),
);
