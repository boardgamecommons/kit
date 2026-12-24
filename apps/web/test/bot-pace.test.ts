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

/** A page with one button that always offers the same move, whoever is to move, as a cell on a board does. */
const BUTTON = `addEventListener('message', (e) => {
  if (e.data?.t !== 'bgc-init') return;
  const [port] = e.ports;
  const button = document.querySelector('button');
  button.onclick = () => port.postMessage({ t: 'propose', move: { go: 1 } });
  port.onmessage = ({ data }) => data.t === 'frame' && port.postMessage({ t: 'shown', seq: data.frame.seq });
  port.postMessage({ t: 'ready', v: 1, catchUp: true });
});`;

async function publish(stack: Stack, { rules = RULES, button = false } = {}): Promise<string> {
  const res = await fetch(`${stack.apiUrl}/api/v1/publish`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({
      manifest: { id: 'round', name: 'Round', version: '1.0.0', licence: 'MIT', assetLicences: ['CC0-1.0'], ai: { art: 'none', audio: 'none', text: 'none', code: 'none' }, minSeats: 4, maxSeats: 4, ...(button ? { ui: 'ui/index.html' } : {}) },
      files: Object.fromEntries(Object.entries({
        'rules.js': rules,
        ...(button ? { 'ui/index.html': '<!doctype html><html><head><script src="main.js" defer></script></head><body><button>Go</button></body></html>', 'ui/main.js': BUTTON } : {}),
      }).map(([path, text]) => [path, Buffer.from(text).toString('base64')])),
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
      await page.addInitScript(() => {
        window.WebSocket = class extends WebSocket {
          constructor(...from: ConstructorParameters<typeof WebSocket>) {
            super(...from);
            this.addEventListener('message', ({ data }) => ((window as any).__newest = JSON.parse(data).frame ?? (window as any).__newest));
          }
        };
      });
      await onHost(page, stack, linkToken, 2);
      await waitYourTurn(page);
      const cells = board(page).locator('[data-move-index]');
      const spot = async (i: number) => (await cells.nth(i).boundingBox())!;
      const [middle, ...corners] = [await spot(60), await spot(1), await spot(119)];
      await page.mouse.click(middle.x + middle.width / 2, middle.y + middle.height / 2);
      await confirmMove(page);
      await waitSeq(page, 1);
      assert.equal(await page.getByTestId('seat-view').getAttribute('data-your-turn'), 'false');
      // A press while the bot still thinks is not on the player's turn: there is no move waiting yet.
      await page.waitForFunction(() => (window as any).__newest?.seq === 2);
      // The bot may have played on the very space the test would press, and that press is refused.
      const taken = await page.evaluate(() => !(window as any).__newest.legalMoves.some((m: { q?: number; r?: number }) => m.q === 1 && m.r === 0));
      const corner = corners[taken ? 1 : 0];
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

// A screen reader, voice control or a switch clicks with no press or key before it, so the shell gets no warning.
for (const where of ['device', 'host'] as const) {
  test(`on the ${where}, a click alone during the bots' moves is never played without Confirm`, async () => {
    await withStack(async (stack) => {
      const linkToken = await publish(stack, { button: true });
      const b = await browser();
      try {
        const page = await b.newPage();
        await (where === 'device' ? onDevice(page, stack, linkToken) : onHost(page, stack, linkToken, 4));
        await waitYourTurn(page);
        const click = () => board(page).getByRole('button').evaluate((el) => (el as HTMLElement).click());
        await click();
        await confirmMove(page);
        await waitSeq(page, 2);
        await click();
        await waitSeq(page, 4);
        await page.locator('[data-testid=confirm-move]:enabled').waitFor();
        await page.waitForTimeout(500);
        await waitSeq(page, 4);
        await confirmMove(page);
        await waitSeq(page, 8);
      } finally {
        await b.close();
      }
    });
  });
}

test('on the device, a click alone while a bot still thinks is refused, not played when it has finished', async () => {
  await withStack(async (stack) => {
    // Slow only in a browser, so that the host's own checks let the game in: the realm there has no stacks.
    const linkToken = await publish(stack, { button: true, rules: RULES.replace("if (op === 'bot')", "if (op === 'bot' && a.state.turn === 1 && typeof new Error().stack !== 'string') for (let i = 0; i < 1e9; i++);\n    if (op === 'bot')") });
    const b = await browser();
    try {
      const page = await b.newPage();
      await onDevice(page, stack, linkToken);
      await waitYourTurn(page);
      const click = () => board(page).getByRole('button').evaluate((el) => (el as HTMLElement).click());
      await click();
      await confirmMove(page);
      await waitSeq(page, 1);
      await click();
      await page.getByTestId('message').getByText('It is not your turn yet.').waitFor();
      assert.equal(await page.getByTestId('seat-view').getAttribute('data-seq'), '1', 'the bots were still thinking');
      await waitSeq(page, 4);
      await page.waitForTimeout(1000);
      await waitSeq(page, 4);
    } finally {
      await b.close();
    }
  });
});

for (const where of ['device', 'host'] as const) {
  test(`on the ${where}, the end screen opens after every bot's last move has been seen`, async () => {
    await withStack(async (stack) => {
      const linkToken = await publish(stack, { rules: RULES.replaceAll('< 40', '< 4') });
      const b = await browser();
      try {
        const page = await b.newPage();
        await (where === 'device' ? onDevice(page, stack, linkToken) : onHost(page, stack, linkToken, 4));
        await waitYourTurn(page);
        await note(page);
        await page.evaluate(() => {
          new MutationObserver((_, o) => {
            if (!document.querySelector('[data-testid=post-game-summary]')) return;
            (window as any).__end = performance.now();
            o.disconnect();
          }).observe(document.body, { subtree: true, childList: true });
        });
        await play(page);
        await page.getByTestId('post-game-summary').waitFor();
        const moves = await seen(page);
        assert.deepEqual(moves.map(([seq]) => seq), [0, 1, 2, 3, 4], 'every move was on the board');
        const after = (await page.evaluate(() => (window as any).__end as number)) - moves.at(-1)![1];
        assert.ok(after > 300, `the end screen came ${after} ms after the last move`);
      } finally {
        await b.close();
      }
    });
  });
}
