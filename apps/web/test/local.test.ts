// A table on this device (ticket 118), in a real browser: played to the end with the host out of reach, reloaded halfway,
// and with the final state a host would reach from the same seed and moves.
import { after, test } from 'node:test';
import assert from 'node:assert/strict';
import { join } from 'node:path';
import type { BrowserContext, Page } from 'playwright-core';
import { Miniflare } from 'miniflare';
import { replay, stateHash, type GameHost, type MatchRecord } from '@boardgamecommons/core';
import { createSandboxPool } from '@boardgamecommons/sandbox';
import { bundleGame } from '../../../packages/cli/src/bundle.ts';
import { workerModules } from '../../../packages/host/test/worker.ts';
import { browser, confirmMove, openDrawer, push, root, waitSeq, waitYourTurn, withStack, type Stack } from '../../../checks/lib.ts';

const pool = createSandboxPool({ size: 1 });
const hosted = new Miniflare({ ...(await workerModules('test/fixtures/probe.ts')), compatibilityDate: '2026-07-01' });
after(() => Promise.all([pool.close(), hosted.dispose()]));

type Run = (bundle: string, op: string, argsJson: string) => Promise<string>;
/** The rules as the two hosts run them: the Reference host's worker pool, and the hosted host's Worker. */
const ENGINES: Record<string, Run> = {
  reference: (bundle, op, argsJson) => pool.run(bundle, op, argsJson, { cpuMs: 1000 }),
  hosted: async (bundle, op, argsJson) => {
    const res = await hosted.dispatchFetch('http://rules/calls', { method: 'POST', body: JSON.stringify([{ digest: String(bundle.length), bundle, op, argsJson, cpuMs: 1000 }]) });
    const [{ outcome }] = (await res.json()) as [{ outcome: { ok: boolean; value: string; message?: string } }];
    if (!outcome.ok) throw new Error(outcome.message);
    return outcome.value;
  },
};
function hostWith(run: Run, bundle: string): GameHost {
  const call = async (op: string, args: object) => JSON.parse(await run(bundle, op, JSON.stringify(args)));
  return {
    setup: (seats, rngSeed, options) => call('setup', { seats, rngSeed, options }),
    apply: (state, seat, move, rngSeed) => call('apply', { state, seat, move, rngSeed }),
    view: (state, seat) => call('view', { state, seat }),
    status: (state) => call('status', { state }),
    bot: (state, seat, rngSeed, difficulty) => call('bot', { state, seat, rngSeed, difficulty }),
    abandon: (state, seat) => call('abandon', { state, seat }),
  };
}

/** A table as this browser stores it. */
const stored = (page: Page, tableId: string) =>
  page.evaluate((id) => new Promise<any>((done, fail) => {
    const open = indexedDB.open('bgc:local');
    open.onerror = () => fail(open.error);
    open.onsuccess = () => {
      const get = open.result.transaction('tables').objectStore('tables').get(id);
      get.onsuccess = () => (open.result.close(), done(get.result));
    };
  }), tableId);

const watch = (page: Page) => {
  const errors: string[] = [];
  page.on('pageerror', (e) => errors.push(e.message));
  page.on('console', (m) => m.type() === 'error' && !/Failed to load resource/.test(m.text()) && errors.push(m.text()));
  return errors;
};

/** Starts a table against bots from the game's own page. */
async function start(page: Page, stack: Stack, linkToken: string): Promise<string> {
  await page.goto(`${stack.shellUrl}/g/${linkToken}?local`);
  await page.locator('input[name=nickname]').fill('Ada');
  await page.getByTestId('mode-bots').click();
  await page.locator('form button.primary').click();
  await page.waitForURL(/\/t\/local-/);
  await waitYourTurn(page);
  return page.url().split('/').at(-1)!;
}

/** Waits until every file of the game is on the device. */
const kept = (page: Page) => page.waitForFunction(() => new Promise<boolean>((done) => {
  const open = indexedDB.open('bgc:local');
  open.onsuccess = () => {
    const all = open.result.transaction('games').objectStore('games').getAll();
    all.onsuccess = () => (open.result.close(), done(all.result.length > 0 && all.result.every((g) => g.complete)));
  };
}), undefined, { polling: 100 });

/** Cuts off the host and the frame origin. Only the shell's own page and script still load: keeping those is the job of the
 * site that mounts the shell. Returns what was asked for anyway. */
async function cutOff(ctx: BrowserContext, stack: Stack): Promise<string[]> {
  const asked: string[] = [];
  await ctx.route((url) => url.origin === new URL(stack.sandboxUrl).origin || url.pathname.startsWith('/api/'), (route) => {
    asked.push(route.request().url());
    return route.abort('internetdisconnected');
  });
  return asked;
}

const seq = async (page: Page) => Number(await page.getByTestId('seat-view').getAttribute('data-seq'));
const over = (page: Page) => page.getByTestId('post-game-summary').isVisible();

async function playOne(page: Page) {
  const before = await seq(page);
  const moves = page.frameLocator('iframe[data-testid=game-frame]').locator('[data-move-index]');
  const confirm = page.locator('[data-testid=confirm-move]');
  for (let k = 0; k < 3 && (k === 0 || (await confirm.isDisabled())); k++) await moves.first().dispatchEvent('click');
  await confirmMove(page);
  await waitSeq(page, before + 1, Infinity);
}

test('Hearts against bots plays to the end with no host, through a reload halfway, and ends as it would on a host', async () => {
  await withStack(async (stack) => {
    const { linkToken } = await push(stack, `${root}/packages/games/hearts`);
    const b = await browser();
    try {
      const ctx = await b.newContext({ viewport: { width: 1280, height: 860 }, reducedMotion: 'reduce' });
      const page = await ctx.newPage();
      const errors = watch(page);
      const tableId = await start(page, stack, linkToken);
      await kept(page);
      await cutOff(ctx, stack);
      for (let i = 0; i < 20; i++) {
        await waitYourTurn(page);
        await playOne(page);
      }
      await waitYourTurn(page);
      const before = await seq(page);
      await page.reload();
      await waitYourTurn(page);
      assert.equal(await seq(page), before, 'the reload lost nothing');
      while (true) {
        await page.locator('[data-testid=seat-view][data-your-turn=true], [data-testid=post-game-summary]').first().waitFor();
        if (await over(page)) break;
        await playOne(page);
      }

      const table = await stored(page, tableId);
      const rec: MatchRecord = table.rec;
      assert.ok(table.ended);
      const { files } = await bundleGame(join(root, 'packages/games/hearts'));
      for (const [name, run] of Object.entries(ENGINES))
        assert.equal((await replay(hostWith(run, Buffer.from(files['rules.js']).toString()), rec, rec.log)).hash, stateHash(rec.state), `the ${name} host ends in the same state`);

      // What a table with nobody else at it does not offer.
      assert.equal(await page.locator('.summary-feedback').count(), 0);
      await page.getByTestId('summary-inspect').click();
      await openDrawer(page);
      for (const id of ['tab-chat', 'drawer-tab-report', 'copy-seat-link', 'invite-qr']) assert.equal(await page.getByTestId(id).count(), 0, id);

      // The queue lists it, and a rematch is another table here.
      await page.goto(`${stack.shellUrl}/queue`);
      await page.locator(`[data-table-id="${tableId}"]`).waitFor();
      await page.goto(`${stack.shellUrl}/t/${tableId}`);
      await page.getByTestId('summary-rematch').click();
      await page.waitForURL((url) => /\/t\/local-/.test(url.pathname) && !url.pathname.endsWith(tableId));
      await waitYourTurn(page);
      assert.deepEqual(errors, []);
    } finally {
      await b.close();
    }
  });
});

test('every Reference game starts on the device, and its state matches both hosts', async () => {
  await withStack(async (stack) => {
    const b = await browser();
    try {
      await Promise.all(['hex', 'terraces'].map(async (name) => {
        const { linkToken } = await push(stack, `${root}/packages/games/${name}`);
        const page = await (await b.newContext({ reducedMotion: 'reduce' })).newPage();
        const errors = watch(page);
        const tableId = await start(page, stack, linkToken);
        for (let i = 0; i < 3; i++) {
          await waitYourTurn(page);
          await playOne(page);
        }
        const { rec } = (await stored(page, tableId)) as { rec: MatchRecord };
        assert.ok(rec.log.length >= 3);
        const { files } = await bundleGame(join(root, 'packages/games', name));
        for (const [engine, run] of Object.entries(ENGINES))
          assert.equal((await replay(hostWith(run, Buffer.from(files['rules.js']).toString()), rec, rec.log)).hash, stateHash(rec.state), `${name} on the ${engine} host`);
        assert.deepEqual(errors, []);
      }));
    } finally {
      await b.close();
    }
  });
});

/** Publishes a two-seat game from its source files. */
async function publish(stack: Stack, id: string, files: Record<string, string>) {
  const res = await fetch(`${stack.apiUrl}/api/v1/publish`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({
      manifest: { id, name: id, version: '1.0.0', licence: 'MIT', assetLicences: ['CC0-1.0'], ai: { art: 'none', audio: 'none', text: 'none', code: 'none' }, minSeats: 2, maxSeats: 2, ...(files['ui/index.html'] ? { ui: 'ui/index.html' } : {}) },
      files: Object.fromEntries(Object.entries(files).map(([path, text]) => [path, Buffer.from(text).toString('base64')])),
    }),
  });
  const body = (await res.json()) as { versionId: string; linkToken: string; error?: string };
  assert.equal(res.status, 200, body.error);
  return body;
}

/** Seats take turns; `view` and `apply` are the bodies of those two operations. */
const rules = ({ view = 'null', apply = '' } = {}) => `globalThis.__bgc = (op, json) => {
  const a = JSON.parse(json);
  const status = (s) => ({ activeSeats: s.turn < 8 ? [s.seats[s.turn % 2]] : [], outcome: s.turn < 8 ? null : { winners: [s.seats[0]] } });
  const run = () => {
    if (op === 'setup') return { seats: a.seats, turn: 0 };
    if (op === 'status') return status(a.state);
    if (op === 'view') return { ...status(a.state), view: ${view}, legalMoves: a.seat === status(a.state).activeSeats[0] ? [{ go: 1 }] : [] };
    if (op === 'apply') { ${apply} return { ok: true, legal: true, state: { ...a.state, turn: a.state.turn + 1 }, events: [] }; }
    if (op === 'bot') return { go: 1 };
    if (op === 'abandon') return a.state;
    return op === 'secrets' ? [] : {};
  };
  return JSON.stringify(run());
};`;

test("a game on the device can't reach the site, its storage or the network, from its rules or its page", async () => {
  await withStack(async (stack) => {
    // What the rules find around them, sent out as the view.
    const seen = `Object.fromEntries(['fetch','XMLHttpRequest','WebSocket','importScripts','indexedDB','caches','BroadcastChannel','setTimeout','navigator','crypto','Date','document','localStorage'].map((name) => [name, typeof globalThis[name]]))`;
    const page = `
      const report = {};
      const attempt = (name, f) => { try { report[name] = String(f() ?? 'got in'); } catch { report[name] = 'blocked'; } };
      const settle = (name, start) => new Promise((done) => {
        const say = (what) => () => { report[name] = what; done(); };
        try { start(say('got in'), say('blocked')); } catch { say('blocked')(); }
      });
      attempt('origin', () => self.origin);
      attempt('parent', () => parent.document.title);
      attempt('localStorage', () => localStorage.length);
      attempt('cookie', () => document.cookie);
      addEventListener('message', async (e) => {
        if (e.data?.t !== 'bgc-init') return;
        await settle('fetch', (yes, no) => fetch('${stack.shellUrl}/api/v1/tables?visibility=public').then(yes, no));
        await settle('image', (yes, no) => { const img = new Image(); img.onload = yes; img.onerror = no; img.src = '${stack.shellUrl}/icon.svg'; });
        await settle('indexedDB', (yes, no) => { const req = indexedDB.open('bgc:local'); req.onsuccess = yes; req.onerror = no; });
        const [port] = e.ports;
        port.onmessage = ({ data }) => {
          if (data.t !== 'frame') return;
          report.rules = Object.entries(data.frame.view).filter(([, type]) => type !== 'undefined').map(([name]) => name);
          document.body.dataset.report = JSON.stringify(report);
        };
        port.postMessage({ t: 'ready', version: 1 });
      });`;
    const { linkToken } = await publish(stack, 'nosy', { 'rules.js': rules({ view: seen }), 'ui/index.html': '<!doctype html><html><head><script src="main.js" defer></script></head><body></body></html>', 'ui/main.js': page });
    const b = await browser();
    try {
      const view = await (await b.newContext()).newPage();
      await view.goto(`${stack.shellUrl}/g/${linkToken}?local`);
      await view.locator('input[name=nickname]').fill('Ada');
      await view.getByTestId('mode-bots').click();
      await view.locator('form button.primary').click();
      await view.waitForURL(/\/t\/local-/);
      const body = view.frameLocator('iframe[data-testid=game-frame]').locator('body[data-report]');
      await body.waitFor({ state: 'attached' });
      assert.deepEqual(JSON.parse((await body.getAttribute('data-report'))!), { origin: 'null', parent: 'blocked', localStorage: 'blocked', cookie: 'blocked', fetch: 'blocked', image: 'blocked', indexedDB: 'blocked', rules: [] });
      const frames = view.frames().filter((f) => f.parentFrame());
      assert.equal(frames.length, 2, 'the page and the rules each have a frame of their own');
      for (const f of frames) assert.equal(await f.evaluate(() => self.origin), 'null');
    } finally {
      await b.close();
    }
  });
});

test('rules that never answer are stopped, a withdrawn game closes its table, and a table the browser lost says so', async () => {
  await withStack(async (stack) => {
    // Only in a browser's worker, so that the host's own checks let the game in.
    const stuck = rules({ apply: 'while (a.seat === "s0" && a.state.turn === 2 && globalThis.WorkerGlobalScope);' });
    const { linkToken, versionId } = await publish(stack, 'stuck', { 'rules.js': stuck });
    const b = await browser();
    try {
      const page = await (await b.newContext()).newPage();
      await page.clock.install();
      await start(page, stack, linkToken);
      const board = page.frameLocator('iframe[data-testid=game-frame]').getByRole('button').first();
      await board.click();
      await confirmMove(page);
      await waitSeq(page, 2);
      await board.click();
      await confirmMove(page);
      await page.clock.fastForward(21_000);
      await page.getByTestId('message').getByText('took too long').waitFor();
      assert.equal(await seq(page), 2, 'the table stays where it was');

      await fetch(`${stack.apiUrl}/api/v1/versions/${encodeURIComponent(versionId)}/revoke`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ linkToken, reason: 'A card was wrong' }) });
      await page.reload();
      await page.getByText('Withdrawn: A card was wrong').first().waitFor();

      await page.evaluate(() => new Promise((done) => { indexedDB.deleteDatabase('bgc:local').onsuccess = done; }));
      await page.reload();
      await page.getByTestId('table-load-error').getByText('This table is not on this device.').waitFor();
    } finally {
      await b.close();
    }
  });
});

test('two tabs on one table agree, and a browser that keeps nothing plays at the host instead', async () => {
  await withStack(async (stack) => {
    const { linkToken } = await publish(stack, 'plain', { 'rules.js': rules() });
    const b = await browser();
    try {
      const ctx = await b.newContext();
      const first = await ctx.newPage();
      const tableId = await start(first, stack, linkToken);
      const second = await ctx.newPage();
      await second.goto(first.url());
      await waitYourTurn(second);
      for (const [tab, seqNow] of [[second, 2], [first, 4]] as const) {
        await tab.frameLocator('iframe[data-testid=game-frame]').getByRole('button').first().click();
        await confirmMove(tab);
        await Promise.all([first, second].map((page) => waitSeq(page, seqNow)));
      }
      // Leaving deletes the game, in both tabs.
      await openDrawer(first);
      await first.getByTestId('leave-table').click();
      await first.getByTestId('confirm-leave').click();
      await first.getByTestId('left-table-notice').waitFor();
      assert.equal(await stored(first, tableId), undefined);

      const bare = await (await b.newContext()).newPage();
      await bare.addInitScript(() => { IDBFactory.prototype.open = () => { throw new Error('storage is off'); }; });
      await bare.goto(`${stack.shellUrl}/g/${linkToken}?local`);
      await bare.locator('input[name=nickname]').fill('Ada');
      await bare.getByTestId('mode-bots').click();
      await bare.locator('form button.primary').click();
      await bare.waitForURL(/\/t\/(?!local-)/);
      await waitYourTurn(bare);
    } finally {
      await b.close();
    }
  });
});
