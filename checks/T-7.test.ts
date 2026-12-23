// T-7: bots fill empty seats, labelled as bots. Acceptance: no hidden bots.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { Seat, browser, createTable, push, root, withStack } from './lib.ts';

test('1 human and 3 bots play Hearts; every non-human move comes from a seat labelled Bot, in data and on screen', async () => {
  await withStack(async (stack) => {
    const { linkToken } = await push(stack, `${root}/packages/games/hearts`);
    const { tableId, joinUrl } = await createTable(stack, linkToken, 4, [1, 2, 3]);
    const b = await browser();
    try {
      const page = await b.newPage();
      await page.goto(joinUrl);
      await page.locator('input[name=nickname]').fill('human');
      await page.locator('[data-testid=join]').click();
      await page.locator('[data-testid=seated]').waitFor();
      const token = await page.evaluate(() => (window as any).__bgcToken);
      const me = new Seat(stack, tableId, token);
      let f = await me.connect();
      assert.equal(f.bots.length, 3);
      // Play through at least two full tricks.
      for (let i = 0; i < 30 && f.log.filter((e) => e.seat !== f.seat).length < 12; i++) {
        if (f.legalMoves.length) me.send({ t: 'move', move: f.legalMoves[0], clientMoveId: `h${i}` });
        f = ((await me.next((m) => m.t === 'frame' && m.frame.seq > f.seq && (m.frame.legalMoves.length > 0 || !!m.frame.outcome), 15_000)) as any).frame;
      }
      const movers = new Set(f.log.map((e) => e.seat));
      for (const s of movers) assert.ok(s === f.seat || f.bots.includes(s), `seat ${s} moved but is neither the human nor a labelled bot`);
      assert.ok([...movers].filter((s) => f.bots.includes(s)).length === 3, 'all three bots played');
      await page.waitForFunction(() => document.querySelectorAll('[data-testid=seat][data-bot=true]').length === 3);
      for (const badge of await page.locator('[data-testid=seat][data-bot=true]').all()) assert.match((await badge.innerText()) ?? '', /\bBot\b/);
      assert.equal(await page.locator('[data-testid=seat][data-bot=false]').count(), 1);
      me.close();
    } finally {
      await b.close();
    }
  });
});
