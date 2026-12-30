// Two people play Millrace with a bot: one on a phone with a finger, one on a computer with the keyboard. They share the result, and neither is
// ever sent the face of a card they may not read.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdirSync, readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import type { Page } from 'playwright-core';
import type { Frame } from '@boardgamecommons/core';
import { browser, confirmMove, createTable, push, root, withStack } from '../../../checks/lib.ts';
import type { View } from '../../../packages/games/millrace/src/index.ts';

const axeSource = readFileSync(createRequire(import.meta.url).resolve('axe-core/axe.min.js'), 'utf8');
const shots = process.env.SHOTS;
if (shots) mkdirSync(shots, { recursive: true });

async function clean(page: Page, label: string) {
  const frame = page.frames().find((f) => f !== page.mainFrame())!;
  await frame.evaluate(axeSource);
  const found = await frame.evaluate(async () => (await (window as any).axe.run(document, { runOnly: ['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa', 'wcag22aa'], resultTypes: ['violations'] })).violations.map((v: any) => `${v.id}: ${v.nodes.map((n: any) => n.target).join(' ')}`));
  assert.deepEqual(found, [], label);
}

test('a phone and a keyboard play a whole game and see the same result', async () => {
  await withStack(async (stack) => {
    const { linkToken } = await push(stack, `${root}/packages/games/millrace`);
    const { joinUrl } = await createTable(stack, linkToken, 3, [2], { options: { valley: 10, level: 5 } });
    const b = await browser();
    try {
      const errors: string[] = [];
      const players = [];
      for (const [name, options] of [['Ana', { viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true }], ['Ben', { viewport: { width: 1280, height: 720 } }]] as const) {
        const page = await (await b.newContext({ ...options, colorScheme: 'dark', bypassCSP: true })).newPage();
        const player = { name, page, table: page.frameLocator('iframe[data-testid=game-frame]'), frames: [] as Frame[] };
        page.on('pageerror', (e) => errors.push(`${name}: ${e}`));
        page.on('websocket', (ws) => ws.on('framereceived', (f) => { const m = JSON.parse(String(f.payload)); if (m.t === 'frame') player.frames.push(m.frame); }));
        await page.goto(joinUrl);
        await page.fill('input[name=nickname]', name);
        await page.click('[data-testid=join]');
        await page.locator('[data-testid=seat-view]').waitFor();
        players.push(player);
      }
      const [ana, ben] = players;
      for (const p of players) await p.table.locator('button[data-card]').first().waitFor();

      // They open the first gate in hand. Even at level five a random deal can let them win.
      const lay = async (p: typeof ana, first: boolean) => {
        const card = p.table.locator('button[data-card]').first();
        if (p === ana) await card.tap();
        else {
          await card.focus();
          await p.page.keyboard.press('Enter');
        }
        await p.table.locator('button[data-card][aria-pressed=true]').waitFor();
        if (first) await clean(p.page, `${p.name}, with a card chosen`);
        if (shots && first) await p.page.screenshot({ path: `${shots}/${p.name}.png` });
      };
      await lay(ana, true);
      const lanterns = ana.table.locator('button[data-lanterns]');
      const box = (await lanterns.boundingBox())!;
      assert.ok(box.width >= 44 && box.height >= 44, 'the lanterns are a fingertip wide');
      await lanterns.tap();
      // Until the table hears of the new choice, Confirm would still lay the card.
      await ana.table.locator('button[data-lanterns][aria-pressed=true]').waitFor();
      await confirmMove(ana.page);
      const until = Date.now() + 120_000;
      const over = () => ana.frames.at(-1)!.outcome;
      const laid = new Set<string>();
      while (!over()) {
        assert.ok(Date.now() < until, 'the game stalled');
        for (const p of players) {
          const f = p.frames.at(-1)!;
          const key = `${p.name}:${(f.view as unknown as View).round}`;
          if (f.outcome || laid.has(key) || !f.activeSeats.includes(f.seat!)) continue;
          laid.add(key);
          await p.page.locator('[data-testid=seat-view][data-your-turn=true]').waitFor();
          await lay(p, p === ben && laid.size === 2);
          await confirmMove(p.page);
        }
        await ana.page.waitForTimeout(100);
      }

      const final = ana.frames.at(-1)!.view as unknown as View;
      const won = final.phase === 'won';
      assert.equal(final.phase, won ? 'won' : 'lost');
      const reason = won ? /rounds? to spare|In the last round/ : final.end === 'flood' ? /Flooded in round/ : /Out of time/;
      for (const p of players) {
        await p.page.locator('[data-testid=post-game-summary]').waitFor();
        const last = p.frames.at(-1)!;
        assert.equal(last.outcome?.together?.won, won);
        assert.equal((last.view as unknown as View).phase, final.phase);
        assert.equal(await p.page.locator('#summary-title').textContent(), won ? 'The table wins!' : 'The table loses');
        // The story arrives a moment after the summary.
        await p.page.locator('[data-testid=post-game-summary]').getByText(reason).first().waitFor();
        if (shots) await p.page.screenshot({ path: `${shots}/${p.name}-end.png` });
      }

      // Each was sent only faces they may read: their own, one a lantern showed, or a card of a finished round.
      for (const p of players) {
        let shown = 0;
        for (const { seat, view } of p.frames) {
          const v = view as unknown as View;
          for (const c of [...Object.entries(v.hands).flatMap(([s, hand]) => (s === seat ? [] : hand)), ...v.laid.filter((c) => c.seat !== seat), ...v.wind]) {
            if (c.shown) shown++;
            else assert.equal(c.face, null, `${p.name} was sent a face`);
          }
        }
        if (p === ben) assert.ok(shown > 0, 'Ben read the card Ana lit');
      }
      assert.deepEqual(errors, []);
    } finally {
      await b.close();
    }
  });
});
