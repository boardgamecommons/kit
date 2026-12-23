// The pause between bots' moves in a real browser (ticket 127), at a table on the device and at one on a host.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import type { Page } from 'playwright-core';
import { browser, confirmMove, createTable, join, push, root, waitSeq, waitYourTurn, withStack, type Stack } from '../../../checks/lib.ts';

/** Four seats in turn, three of them bots. */
const RULES = `globalThis.__bgc = (op, json) => {
  const a = JSON.parse(json);
  const status = (s) => ({ activeSeats: s.turn < 40 ? [s.seats[s.turn % 4]] : [], outcome: s.turn < 40 ? null : { winners: [s.seats[0]] } });
  const run = () => {
    if (op === 'setup') return { seats: a.seats, turn: 0 };
    if (op === 'status') return status(a.state);
    if (op === 'view') return { ...status(a.state), view: { turn: a.state.turn }, legalMoves: a.seat === status(a.state).activeSeats[0] ? [{ go: 1 }] : [] };
    if (op === 'apply') return { ok: true, legal: true, state: { ...a.state, turn: a.state.turn + 1 }, events: [] };
    if (op === 'bot') return { go: 1 };
    if (op === 'abandon') return a.state;
    return op === 'secrets' ? [] : {};
  };
  return JSON.stringify(run());
};`;

async function publish(stack: Stack): Promise<string> {
  const res = await fetch(`${stack.apiUrl}/api/v1/publish`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({
      manifest: { id: 'round', name: 'Round', version: '1.0.0', licence: 'MIT', assetLicences: ['CC0-1.0'], ai: { art: 'none', audio: 'none', text: 'none', code: 'none' }, minSeats: 4, maxSeats: 4 },
      files: { 'rules.js': Buffer.from(RULES).toString('base64') },
    }),
  });
  const body = (await res.json()) as { linkToken: string; error?: string };
  assert.equal(res.status, 200, body.error);
  return body.linkToken;
}

/** Opens a table on the device from the game's page. */
async function onDevice(page: Page, stack: Stack, linkToken: string) {
  await page.goto(`${stack.shellUrl}/g/${linkToken}?local`);
  await page.locator('input[name=nickname]').fill('Ada');
  await page.getByTestId('mode-bots').click();
  await page.locator('form button.primary').click();
  await page.waitForURL(/\/t\/local-/);
}

/** Opens a table on the host, already seated. */
async function onHost(page: Page, stack: Stack, linkToken: string, seats: number) {
  const { tableId } = await createTable(stack, linkToken, seats, Array.from({ length: seats - 1 }, (_, i) => i + 1));
  const { token } = await join(stack, tableId, 'Ada');
  await page.addInitScript(([id, token]) => localStorage.setItem('bgc:seats', JSON.stringify({ [id]: { token, nickname: 'Ada', game: 'round' } })), [tableId, token]);
  await page.goto(`${stack.shellUrl}/t/${tableId}`);
}

/** Notes when the table shows each move. */
const note = (page: Page) => page.evaluate(() => {
  const seen: [seq: number, ms: number][] = ((window as any).__seen = []);
  const look = () => {
    const seq = Number(document.querySelector('[data-testid=seat-view]')?.getAttribute('data-seq') ?? NaN);
    if (seq >= 0 && seen.at(-1)?.[0] !== seq) seen.push([seq, performance.now()]);
  };
  new MutationObserver(look).observe(document.body, { subtree: true, childList: true, attributes: true, attributeFilter: ['data-seq'] });
  look();
});
const seen = (page: Page) => page.evaluate(() => (window as any).__seen as [number, number][]);

const board = (page: Page) => page.frameLocator('iframe[data-testid=game-frame]');
async function play(page: Page) {
  await board(page).getByRole('button').first().click();
  await confirmMove(page);
}

for (const where of ['device', 'host'] as const) {
  test(`on the ${where}, each bot's move shows before the next, and a tap shows the rest at once`, async () => {
    await withStack(async (stack) => {
      const linkToken = await publish(stack);
      const b = await browser();
      try {
        const page = await b.newPage();
        await (where === 'device' ? onDevice(page, stack, linkToken) : onHost(page, stack, linkToken, 4));
        await waitYourTurn(page);
        await note(page);

        await play(page);
        await waitSeq(page, 4);
        const first = await seen(page);
        assert.deepEqual(first.map(([seq]) => seq), [0, 1, 2, 3, 4], 'every move was on the board');
        for (let i = 2; i < first.length; i++) assert.ok(first[i][1] - first[i - 1][1] > 300, `move ${first[i][0]} came ${first[i][1] - first[i - 1][1]} ms after the one before`);

        await play(page);
        await waitSeq(page, 6);
        await board(page).locator('body').click({ position: { x: 5, y: 5 } });
        await waitSeq(page, 8);
        assert.deepEqual((await seen(page)).slice(first.length).map(([seq]) => seq), [5, 6, 8], 'the tap skipped to the newest table');

        await page.evaluate(() => {
          const s = JSON.parse(localStorage.getItem('bgc:settings') ?? '{}');
          localStorage.setItem('bgc:settings', JSON.stringify({ text: 100, ...s, motion: 'off' }));
        });
        await page.reload();
        await waitYourTurn(page);
        await note(page);
        await play(page);
        await waitSeq(page, 12);
        const [from, to] = [(await seen(page)).find(([seq]) => seq >= 9)!, (await seen(page)).at(-1)!];
        assert.ok(to[1] - from[1] < 400, 'with motion off the bots do not wait');
      } finally {
        await b.close();
      }
    });
  });
}

test("a press on the board while a bot's move waits lands on the player's own turn", async () => {
  await withStack(async (stack) => {
    const { linkToken } = await push(stack, `${root}/packages/games/hex`);
    const b = await browser();
    try {
      const page = await b.newPage({ viewport: { width: 1280, height: 860 } });
      await onHost(page, stack, linkToken, 2);
      await waitYourTurn(page);
      const cells = board(page).locator('[data-move-index]');
      const spot = async (i: number) => (await cells.nth(i).boundingBox())!;
      const [middle, corner] = [await spot(60), await spot(1)];
      await page.mouse.click(middle.x + middle.width / 2, middle.y + middle.height / 2);
      await confirmMove(page);
      await waitSeq(page, 1);
      assert.equal(await page.getByTestId('seat-view').getAttribute('data-your-turn'), 'false');
      await page.mouse.move(corner.x + corner.width / 2, corner.y + corner.height / 2);
      await page.mouse.down();
      await page.waitForTimeout(80); // as long as a quick finger
      await page.mouse.up();
      await confirmMove(page);
      await waitSeq(page, 3, 4);
    } finally {
      await b.close();
    }
  });
});
