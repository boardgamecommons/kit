// A party plays Loaded Words: eight players, two of them on phones, and a TV that only watches. It is the whole game, from the first word
// loaded to the team that wins.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdirSync, readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import type { Page } from 'playwright-core';
import { createRng } from '@boardgamecommons/core';
import { browser, confirmMove, createTable, join as sit, push, root, Seat, withStack } from '../../../checks/lib.ts';
import { chooseMove } from '../../../packages/games/loaded-words/src/bot.ts';
import type { Move, View } from '../../../packages/games/loaded-words/src/index.ts';

const axeSource = readFileSync(createRequire(import.meta.url).resolve('axe-core/axe.min.js'), 'utf8');
const shots = process.env.SHOTS;
if (shots) mkdirSync(shots, { recursive: true });
const shot = async (page: Page, name: string) => void (shots && (await page.screenshot({ path: `${shots}/${name}.png` })));
const board = (page: Page) => page.frameLocator('iframe[data-testid=game-frame]');

async function clean(page: Page, label: string) {
  const frame = page.frames().find((f) => f !== page.mainFrame())!;
  await frame.evaluate(axeSource);
  const found = await frame.evaluate(async () => (await (window as any).axe.run(document, { runOnly: ['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa', 'wcag22aa'], resultTypes: ['violations'] })).violations.map((v: any) => `${v.id}: ${v.nodes.map((n: any) => n.target).join(' ')}`));
  assert.deepEqual(found, [], label);
}

test('a game of eight finishes, with two on phones and one TV that is told no secret', async () => {
  await withStack(async (stack) => {
    const { linkToken } = await push(stack, `${root}/packages/games/loaded-words`);
    const { tableId, joinUrl } = await createTable(stack, linkToken, 8);
    const b = await browser();
    try {
      const errors: string[] = [];
      const open = async (width: number, height: number, more: object = {}) => {
        const page = await (await b.newContext({ viewport: { width, height }, colorScheme: 'dark', bypassCSP: true, ...more })).newPage();
        page.on('pageerror', (e) => errors.push(String(e)));
        return page;
      };
      const phones: { page: Page; name: string }[] = [];
      for (const name of ['Ana', 'Ben']) {
        const page = await open(390, 844, { hasTouch: true, isMobile: true });
        await page.goto(joinUrl);
        await page.fill('input[name=nickname]', name);
        await page.click('[data-testid=join]');
        await page.locator('[data-testid=seat-view]').waitFor();
        phones.push({ page, name });
      }
      const seats: Seat[] = [];
      for (const name of ['Cleo', 'Dev', 'Eve', 'Finn', 'Gus', 'Hana']) seats.push(new Seat(stack, tableId, (await sit(stack, tableId, name)).token));
      for (const s of seats) await s.connect();

      const tv = await open(1920, 1080);
      const heard: string[] = [];
      tv.on('websocket', (ws) => ws.on('framereceived', (f) => heard.push(String(f.payload))));
      await tv.goto(joinUrl);
      await tv.getByRole('button', { name: 'Watch' }).click();
      await board(tv).locator('canvas').first().waitFor();

      // What each phone does with its turn: the same choices a player has, made with a finger.
      const rng = createRng('party');
      const used: Record<string, Set<string>> = { Ana: new Set(), Ben: new Set() };
      const turn = async ({ page, name }: (typeof phones)[number]) => {
        const table = board(page);
        const phase = (seats[0].latestFrame()!.view as unknown as View).phase;
        used[name].add(phase);
        if (phase === 'name') await table.locator('button[data-word][data-move-index]').nth(rng.int(3)).tap();
        else await table.locator('button[data-tray]').nth(rng.int(4)).tap();
        if (phase === 'weigh') {
          const notches = table.locator('button[data-tip]');
          await notches.first().waitFor();
          assert.equal(await notches.count(), 4);
          const box = (await notches.first().boundingBox())!;
          assert.ok(box.width >= 44 && box.height >= 44, 'a notch is a fingertip wide');
          await notches.nth(rng.int(4)).tap();
        }
        if (used[name].size === 1) await clean(page, `${name}’s phone, ${phase}`);
        await shot(page, `${name}-${phase}`);
        await confirmMove(page);
      };

      const secrets = new Set<string>();
      const sent = new Set<string>();
      const over = () => seats[0].latestFrame()!.outcome;
      const until = Date.now() + 240_000;
      while (!over()) {
        assert.ok(Date.now() < until, `the game stalled in round ${(seats[0].latestFrame()!.view as unknown as View).round}`);
        // Everyone catches up with the first seat, or one still on the last frame would miss its turn and leave all of them waiting.
        const now = seats[0].latestFrame()!.seq;
        await Promise.all(seats.map((s) => s.frameAtLeast(now)));
        for (const s of seats) {
          const f = s.latestFrame()!;
          const v = f.view as unknown as View;
          if (v.mark) secrets.add(v.mark);
          const key = `${f.seat}:${v.round}:${v.phase}`;
          if (!f.activeSeats.includes(f.seat!) || sent.has(key)) continue;
          sent.add(key);
          s.send({ t: 'move', move: chooseMove(v, f.seat!, rng) as Move, clientMoveId: key });
        }
        const seq = seats[0].latestFrame()!.seq;
        const active = seats[0].latestFrame()!.activeSeats;
        for (const [i, phone] of phones.entries()) {
          const key = `s${i}:${(seats[0].latestFrame()!.view as unknown as View).round}:${(seats[0].latestFrame()!.view as unknown as View).phase}`;
          if (!active.includes(`s${i}`) || sent.has(key)) continue;
          sent.add(key);
          await phone.page.locator('[data-testid=seat-view][data-your-turn=true]').waitFor();
          await turn(phone);
        }
        if (sent.size === 12) await shot(tv, 'tv');
        await seats[0].frameAtLeast(seq + 1);
      }

      const { teamScores, winners } = over()!;
      const won = teamScores!.Brass > teamScores!.Slate ? 'Brass' : 'Slate';
      assert.equal(winners.length, 4);
      assert.ok(teamScores![won] >= 15);
      for (const { page, name } of phones) {
        await page.locator('[data-testid=post-game-summary]').waitFor();
        assert.equal(await page.locator('#summary-title').textContent(), `${won} wins!`);
        assert.ok(used[name].size >= 2, `${name} had more than one job`);
        await shot(page, `${name}-end`);
      }
      await tv.waitForFunction(() => /Brass won|Slate won|wins!/.test(document.body.innerText));
      await shot(tv, 'tv-end');

      assert.ok(heard.length > 20 && secrets.size > 4, 'the TV followed the game');
      for (const text of heard) {
        for (const mark of secrets) assert.ok(!text.includes(mark), `the TV was told ${mark}`);
        const msg = JSON.parse(text);
        if (msg.t === 'frame') assert.deepEqual([msg.frame.seat, msg.frame.view.mark, msg.frame.view.tray, msg.frame.legalMoves], [null, null, [], []]);
      }
      assert.deepEqual(errors, []);
      for (const s of seats) s.close();
    } finally {
      await b.close();
    }
  });
});
