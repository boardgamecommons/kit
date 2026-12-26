// A table on this device (ticket 118), in a real browser: played to the end with the host out of reach, reloaded halfway,
// and with the final state a host would reach from the same seed and moves.
import { selectPart } from '../../../scripts/test-parts.ts';
import { after, test } from 'node:test';
import assert from 'node:assert/strict';
import { join } from 'node:path';
import { build } from 'esbuild';
import { existsSync } from 'node:fs';
import { firefox, webkit, type BrowserContext, type Page } from 'playwright-core';
import { Miniflare } from 'miniflare';
import { replay, stateHash, type GameHost, type MatchRecord } from '@boardgamecommons/core';
import { createSandboxPool } from '@boardgamecommons/sandbox';
import { GLOBALS, REALM } from '../src/local/realm.ts';
import { bundleGame } from '../../../packages/cli/src/bundle.ts';
import { workerModules } from '../../../packages/host/test/worker.ts';
import { browser, confirmMove, openDrawer, push, root, waitKept, waitSeq, waitUntil, waitYourTurn, withStack, type Stack } from '../../../checks/lib.ts';

const part = selectPart(import.meta.filename);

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

/** What went wrong on a page. WebKit reports the viewport's `interactive-widget`, which it has no use for, as an error. */
const watch = (page: Page) => {
  const errors: string[] = [];
  page.on('pageerror', (e) => errors.push(e.message));
  page.on('console', (m) => m.type() === 'error' && !/Failed to load resource|^Viewport argument key "interactive-widget"/.test(m.text()) && errors.push(m.text()));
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
  for (let k = 0; k < 3 && (k === 0 || (await confirm.isDisabled())); k++) {
    const left = await moves.count();
    await moves.first().dispatchEvent('click');
    // Until the page has taken the click, the same card is still first, and a second click on a card plays it.
    for (let ms = 0; ms < 10_000 && (await confirm.isDisabled()) && (await moves.count()) === left; ms += 50) await page.waitForTimeout(50);
  }
  await confirmMove(page);
  await waitSeq(page, before + 1, Infinity);
}

if (part('hosts')) test('Hearts against bots plays to the end with no host, through a reload halfway, and ends as it would on a host', async () => {
  await withStack(async (stack) => {
    const { linkToken } = await push(stack, `${root}/packages/games/hearts`);
    const b = await browser();
    try {
      const ctx = await b.newContext({ viewport: { width: 1280, height: 860 }, reducedMotion: 'reduce' });
      // A whole game, so nothing waits between the bots' moves: bot-pace.test.ts covers that.
      await ctx.addInitScript(() => { if (self.origin !== 'null') localStorage.setItem('bgc:settings', JSON.stringify({ text: 100, motion: 'off' })); });
      const page = await ctx.newPage();
      const errors = watch(page);
      const tableId = await start(page, stack, linkToken);
      await waitKept(page);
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
      await page.getByTestId('summary-close').click();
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

if (part('hosts')) test('every Reference game starts on the device, and its state matches both hosts', async () => {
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
async function publish(stack: Stack, id: string, files: Record<string, string>, seats = 2) {
  const res = await fetch(`${stack.apiUrl}/api/v1/publish`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({
      manifest: { id, name: id, version: '1.0.0', licence: 'MIT', assetLicences: ['CC0-1.0'], ai: { art: 'none', audio: 'none', text: 'none', code: 'none' }, minSeats: seats, maxSeats: seats, ...(files['ui/index.html'] ? { ui: 'ui/index.html' } : {}) },
      files: Object.fromEntries(Object.entries(files).map(([path, text]) => [path, Buffer.from(text).toString('base64')])),
    }),
  });
  const body = (await res.json()) as { versionId: string; linkToken: string; error?: string };
  assert.equal(res.status, 200, body.error);
  return body;
}

/** Seats take turns; `view` is what each sees, and `apply` and `bot` run before those two operations answer. */
const rules = ({ view = 'null', apply = '', bot = '' } = {}) => `globalThis.__bgc = (op, json) => {
  const a = JSON.parse(json);
  const status = (s) => ({ activeSeats: s.turn < 8 ? [s.seats[s.turn % 2]] : [], outcome: s.turn < 8 ? null : { winners: [s.seats[0]] } });
  const run = () => {
    if (op === 'setup') return { seats: a.seats, turn: 0 };
    if (op === 'status') return status(a.state);
    if (op === 'view') return { ...status(a.state), view: ${view}, legalMoves: a.seat === status(a.state).activeSeats[0] ? [{ go: 1 }] : [] };
    if (op === 'apply') { ${apply} return { ok: true, legal: true, state: { ...a.state, turn: a.state.turn + 1 }, events: [] }; }
    if (op === 'bot') { ${bot} return { go: 1 }; }
    if (op === 'abandon') return a.state;
    return op === 'secrets' ? [] : {};
  };
  return JSON.stringify(run());
};`;

// Other engines are stricter about what a page with no origin may do: Firefox once left every one of these on "Connecting…".
if (part('engines')) for (const engine of [firefox, webkit]) {
  const name = engine.name();
  test(`every Reference game opens in ${name}, and a bot answers there`, { skip: !process.env.CI && !existsSync(engine.executablePath()) && `${name} is not installed: npx playwright-core install ${name}` }, async () => {
    await withStack(async (stack) => {
      const b = await engine.launch({ headless: true });
      try {
        await Promise.all(['hex', 'hearts', 'terraces'].map(async (game) => {
          const { linkToken } = await push(stack, `${root}/packages/games/${game}`);
          const page = await (await b.newContext({ viewport: { width: 412, height: 800 }, reducedMotion: 'reduce' })).newPage();
          const errors = watch(page);
          await start(page, stack, linkToken);
          if (game === 'hex') {
            await playOne(page);
            await waitSeq(page, 2, Infinity);
            await waitKept(page); // a reload in the middle of a download is refused, which WebKit reports as an error
            await page.reload();
            await waitYourTurn(page);
          }
          assert.deepEqual(errors, [], game);
        }));
      } finally {
        await b.close();
      }
    });
  });
}

if (part('hosts')) test("a game on the device can't reach the site, its storage or the network, from its rules or its page", async () => {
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

if (part('hosts')) test('rules that never answer are stopped, a withdrawn game closes its table, and a table the browser lost says so', async () => {
  await withStack(async (stack) => {
    // Only in a browser, so that the host's own checks let the game in: the realm there has no stacks.
    const stuck = rules({ apply: `while (a.seat === "s0" && a.state.turn === 2 && typeof new Error().stack !== 'string');` });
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
      await withKit(page);
      const tableId = new URL(page.url()).pathname.split('/')[2];
      for (const path of ['log', 'replay', 'replay/frame?move=0']) {
        assert.deepEqual(await kit(page, 'localApi', 'GET', `/tables/${tableId}/${path}`), { status: 410, error: 'This game version was withdrawn: A card was wrong' }, path);
      }

      await page.evaluate(() => new Promise((done) => { indexedDB.deleteDatabase('bgc:local').onsuccess = done; }));
      await page.reload();
      await page.getByTestId('table-load-error').getByText('This table is not on this device.').waitFor();
    } finally {
      await b.close();
    }
  });
});

if (part('hosts')) test('two tabs on one table agree, and a browser that keeps nothing plays at the host instead', async () => {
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

/** Everything a game's rules can see or ask that a browser might answer in its own way. */
const PROBE = `globalThis.__bgc = () => {
  const own = (o, path) => Object.getOwnPropertyNames(o).map((name) => path + name);
  const members = [];
  for (const name of Object.getOwnPropertyNames(globalThis)) {
    const value = globalThis[name];
    if (name === 'globalThis' || name === '__bgc' || !value || !/function|object/.test(typeof value)) continue;
    members.push(...own(value, name + '.'), ...(value.prototype ? own(value.prototype, name + '.prototype.') : []));
  }
  let inherited = [];
  for (let o = Object.getPrototypeOf(globalThis); o && o !== Object.prototype; o = Object.getPrototypeOf(o)) inherited.push(...Object.getOwnPropertyNames(o).filter((name) => o[name] !== undefined));
  let seed = 7;
  const draw = () => (seed = (Math.imul(seed, 1103515245) + 12345) >>> 0) / 4294967296;
  const words = ['a', 'B', 'z', 'Z', '\\u00e4', '\\u00e9', 'e\\u0301', '\\u{1f600}', '\\uffff', '', 'abc', 'ab', 'I', '\\u0130', '\\u00df', 'undefined'];
  const sorts = [];
  for (let n = 0; n < 160; n++) {
    const list = Array.from({ length: n }, () => Math.floor(draw() * n));
    for (const [name, compare] of Object.entries({ numbers: (a, b) => a - b, backwards: (a, b) => b - a, greater: (a, b) => a > b, less: (a, b) => a < b ? -1 : 1, drawn: () => draw() - 0.5, blank: () => {} })) {
      let asked = 0;
      sorts.push(name + ' ' + list.slice().sort((a, b) => (asked++, compare(a, b))) + ' in ' + asked);
    }
    sorts.push(String(list.toSorted((a, b) => a > b)));
  }
  const holes = [3, , undefined, 1, , 2].sort((a, b) => a - b);
  return JSON.stringify({
    globals: Object.getOwnPropertyNames(globalThis).filter((name) => name !== '__bgc').sort(), inherited, members,
    compare: words.map((a) => words.map((b) => a.localeCompare(b))), words: words.map((w) => [w.toLocaleUpperCase('tr'), w.toLocaleLowerCase('tr')]),
    sorted: words.slice().sort((a, b) => a.localeCompare(b)), plain: words.slice().sort(),
    numbers: [1234567.891, -1e21, 0.5, NaN].map((n) => n.toLocaleString('de-DE')), list: [1234.5, 'x', null, 12345n].toLocaleString(), big: (12345678n).toLocaleString(), typed: new Uint16Array([1234, 5]).toLocaleString(),
    sorts, holes: [holes.length, Object.keys(holes), holes.map(String)],
  });
};`;

if (part('hosts')) test("the rules' realm on the device answers as QuickJS does", async () => {
  const host = JSON.parse(await pool.run(PROBE, 'x', '{}', { cpuMs: 5000 }));
  const b = await browser();
  try {
    const page = await b.newPage();
    const device = JSON.parse(await page.evaluate((code) => new Promise<string>((done, fail) => {
      const worker = new Worker(URL.createObjectURL(new Blob([`addEventListener('message', (e) => e.ports[0].postMessage(globalThis.__bgc()));\n${code}`], { type: 'text/javascript' })));
      const { port1, port2 } = new MessageChannel();
      worker.onerror = (e) => fail(new Error(e.message));
      port1.onmessage = (e) => done(e.data);
      worker.postMessage(null, [port2]);
    }), `${REALM}\n${PROBE}`));
    // Only QuickJS has InternalError. A browser has SharedArrayBuffer only on a site that isolates itself, and this page does not.
    assert.deepEqual([...GLOBALS].sort(), host.globals, 'GLOBALS lists what QuickJS has');
    assert.deepEqual(device.globals, host.globals.filter((name: string) => !/^(InternalError|SharedArrayBuffer)$/.test(name)));
    // Two numbers and two symbols that a browser won't delete.
    assert.deepEqual(device.inherited, ['TEMPORARY', 'PERSISTENT']);
    const known = new Set(host.members);
    assert.deepEqual(device.members.filter((name: string) => !known.has(name)), ['Symbol.dispose', 'Symbol.asyncDispose']);
    for (const what of ['compare', 'words', 'sorted', 'plain', 'numbers', 'list', 'big', 'typed', 'sorts', 'holes']) assert.deepEqual(device[what], host[what], what);
  } finally {
    await b.close();
  }
});

/** The games as this browser stores them. */
const storedGames = (page: Page) =>
  page.evaluate(() => new Promise<any[]>((done) => {
    const open = indexedDB.open('bgc:local');
    open.onsuccess = () => {
      const all = open.result.transaction('games').objectStore('games').getAll();
      all.onsuccess = () => (open.result.close(), done(all.result));
    };
  }));

/** The module the Platform imports as `@boardgamecommons/shell/local`, as `kit` in this page. */
async function withKit(page: Page) {
  const { outputFiles } = await build({ entryPoints: [join(root, 'apps/web/src/local/index.ts')], bundle: true, write: false, format: 'iife', globalName: 'kit', platform: 'browser', logLevel: 'silent' });
  await page.evaluate(`${outputFiles[0].text}; globalThis.kit = kit;`);
}
const kit = (page: Page, name: 'isGameKept' | 'keepGame' | 'startLocalTable' | 'localApi', ...args: unknown[]): Promise<any> =>
  page.evaluate(async ([fn, given]) => {
    const answer = await (globalThis as any).kit[fn as string](...(given as unknown[]));
    return answer instanceof Response ? { status: answer.status, ...(await answer.json()) } : answer;
  }, [name, args] as const);
const inStore = (page: Page, store: string, change: string) => page.evaluate(`new Promise((done, fail) => {
  const open = indexedDB.open('bgc:local');
  open.onsuccess = () => {
    const tx = open.result.transaction('${store}', 'readwrite');
    (${change})(tx.objectStore('${store}'));
    tx.oncomplete = () => (open.result.close(), done());
    tx.onabort = () => fail(tx.error);
  };
})`);

if (part('storage')) test('a game counts as kept only once its files are on disk, and a half-downloaded version leaves the last one playable', async () => {
  await withStack(async (stack) => {
    const { linkToken } = await push(stack, `${root}/packages/games/hex`);
    const b = await browser();
    try {
      const ctx = await b.newContext();
      const page = await ctx.newPage();
      await page.goto(stack.shellUrl);
      await withKit(page);
      await page.evaluate(() => {
        const put = IDBObjectStore.prototype.put;
        IDBObjectStore.prototype.put = function (value, key) {
          if (this.name === 'files' && !(globalThis as any).room) throw new DOMException('no room', 'QuotaExceededError');
          return put.call(this, value, key);
        };
      });
      assert.match((await kit(page, 'keepGame', linkToken)).error, /free space/);
      assert.equal(await kit(page, 'isGameKept', linkToken), false);
      assert.deepEqual((await storedGames(page)).map((g) => g.complete), [false]);
      await page.evaluate(() => ((globalThis as any).room = true));
      assert.deepEqual(await kit(page, 'keepGame', linkToken), { ok: true }, 'the files in memory go to disk once there is room');
      assert.equal(await kit(page, 'isGameKept', linkToken), true);

      // A newer version whose rules arrived and whose other files did not.
      const [{ versionId }] = await storedGames(page);
      await inStore(page, 'games', `(games) => (games.getAll().onsuccess = (e) => { const [g] = e.target.result; games.put({ ...g, versionId: 'newer', complete: false, added: g.added + 1 }, 'newer'); })`);
      await cutOff(ctx, stack);
      await page.reload();
      await withKit(page);
      assert.equal(await kit(page, 'isGameKept', linkToken), true);
      const { tableId } = await kit(page, 'startLocalTable', { linkToken, seats: 2, nickname: 'Ada' });
      assert.equal((await stored(page, tableId)).rec.version, versionId);
    } finally {
      await b.close();
    }
  });
});

if (part('storage')) test("a move is saved before the bots think, a rematch can't bring back a table that has gone, and a lost seat is found again", async () => {
  await withStack(async (stack) => {
    // As above, only in a browser.
    const slowBot = rules({ bot: "while (a.state.turn === 1 && typeof new Error().stack !== 'string');" });
    const { linkToken } = await publish(stack, 'slow-bot', { 'rules.js': slowBot });
    const quick = await publish(stack, 'quick', { 'rules.js': rules() });
    const b = await browser();
    try {
      const page = await (await b.newContext()).newPage();
      const tableId = await start(page, stack, linkToken);
      await page.frameLocator('iframe[data-testid=game-frame]').getByRole('button').first().click();
      await confirmMove(page);
      for (let i = 0; i < 100 && (await stored(page, tableId)).rec.log.length === 0; i++) await page.waitForTimeout(50);
      assert.deepEqual((await stored(page, tableId)).rec.log.map((e: { seat: string }) => e.seat), ['s0'], 'closing the page now loses nothing');

      const ended = await start(page, stack, quick.linkToken);
      for (let i = 0; i < 4; i++) {
        await waitYourTurn(page);
        await page.frameLocator('iframe[data-testid=game-frame]').getByRole('button').first().click();
        await confirmMove(page);
        await waitSeq(page, 2 * (i + 1));
      }
      await page.getByTestId('post-game-summary').waitFor();

      // The browser forgets who sat there, and the table stays on the list.
      await page.evaluate((id) => {
        const seats = JSON.parse(localStorage.getItem('bgc:seats')!);
        delete seats[id];
        localStorage.setItem('bgc:seats', JSON.stringify(seats));
      }, ended);
      await inStore(page, 'tables', `(tables) => (tables.get('${ended}').onsuccess = (e) => tables.put({ ...e.target.result, saved: 0 }, '${ended}'))`);
      await page.goto(`${stack.shellUrl}/t/${ended}`);
      await page.waitForFunction((id) => JSON.parse(localStorage.getItem('bgc:seats')!)[id], ended);

      // Another tab deletes the table while a rematch waits for its turn.
      await withKit(page);
      await page.evaluate((id) => {
        (globalThis as any).held = navigator.locks.request(`bgc:${id}`, () => new Promise((go) => ((globalThis as any).release = go)));
      }, ended);
      const rematch = kit(page, 'localApi', 'POST', `/tables/${ended}/rematch`);
      await waitUntil(page, 'the rematch to wait for its table', async (id) => (await navigator.locks.query()).pending!.some((l) => l.name === `bgc:${id}`), ended);
      await inStore(page, 'tables', `(tables) => tables.delete('${ended}')`);
      await page.evaluate(() => (globalThis as any).release());
      assert.equal((await rematch).status, 404);
      assert.equal(await stored(page, ended), undefined);
    } finally {
      await b.close();
    }
  });
});

if (part('storage')) test('a table on the device plays with the options it was given, as a host does, and one from before options still opens', async () => {
  await withStack(async (stack) => {
    const { linkToken } = await push(stack, `${root}/packages/games/hex`);
    const b = await browser();
    try {
      const page = await (await b.newContext({ reducedMotion: 'reduce' })).newPage();
      const errors = watch(page);
      await page.goto(stack.shellUrl);
      await withKit(page);
      for (const options of [{ size: 8 }, { size: '7' }, { colour: 1 }]) {
        const here = await kit(page, 'startLocalTable', { linkToken, seats: 2, nickname: 'Ada', options });
        const there = await fetch(`${stack.apiUrl}/api/v1/tables`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ linkToken, seats: 2, bots: [1], options }) });
        assert.deepEqual({ status: here.status, error: here.error }, { status: there.status, error: ((await there.json()) as { error: string }).error });
      }
      const { tableId } = await kit(page, 'startLocalTable', { linkToken, seats: 2, nickname: 'Ada', options: { size: 7 } });
      const changed = [{ id: 'size', label: 'Board size', value: 7, text: '7' }];
      assert.deepEqual((await kit(page, 'localApi', 'GET', `/tables/${tableId}`)).changedOptions, changed);

      await page.goto(`${stack.shellUrl}/t/${tableId}`);
      while (true) {
        await page.locator('[data-testid=seat-view][data-your-turn=true], [data-testid=post-game-summary]').first().waitFor();
        if (await over(page)) break;
        await playOne(page);
      }
      const { rec } = (await stored(page, tableId)) as { rec: MatchRecord };
      assert.deepEqual(rec.options, { size: 7 });
      const { files } = await bundleGame(join(root, 'packages/games/hex'));
      for (const [engine, run] of Object.entries(ENGINES))
        assert.equal((await replay(hostWith(run, Buffer.from(files['rules.js']).toString()), rec, rec.log)).hash, stateHash(rec.state), `the ${engine} host ends in the same state`);

      await withKit(page);
      const raw = await kit(page, 'localApi', 'GET', `/tables/${tableId}/replay`);
      assert.deepEqual(raw.options, { size: 7 });
      assert.equal(raw.finalHash, stateHash(rec.state));
      const last = await kit(page, 'localApi', 'GET', `/tables/${tableId}/replay/frame?move=${rec.log.length}`);
      assert.equal(last.moveIndex, rec.log.length, 'the replay sets up the same board');

      // Swap seats: the bot goes first this time, on the same board. Then the summary counts both games.
      assert.deepEqual(rec.bots, ['s1']);
      await page.goto(`${stack.shellUrl}/t/${tableId}`);
      assert.equal(await page.locator('[data-testid^=standing-wins]').count(), 0, 'one game has no score to keep');
      await page.getByTestId('summary-swap').click();
      await page.waitForURL((url) => /\/t\/local-/.test(url.pathname) && !url.pathname.endsWith(tableId));
      const swapped = page.url().split('/').at(-1)!;
      // This browser never chose a figure, so the one it has by its first seat goes with it to the other.
      const board = page.frameLocator('iframe[data-testid=game-frame]').locator('.figure');
      await board.nth(1).waitFor();
      assert.deepEqual(Object.fromEntries(await board.evaluateAll((e) => e.map((x) => [(x as HTMLElement).dataset.seat, (x as HTMLElement).dataset.figure]))), { s0: 'deuce', s1: 'penny' });
      while (true) {
        await page.locator('[data-testid=seat-view][data-your-turn=true], [data-testid=post-game-summary]').first().waitFor();
        if (await over(page)) break;
        await playOne(page);
      }
      const second = await stored(page, swapped);
      assert.deepEqual([second.rec.bots, second.rec.options], [['s0'], { size: 7 }]);
      const won = { s0: 0, s1: 0 } as Record<string, number>;
      won[{ s0: 's1', s1: 's0' }[(await stored(page, tableId)).outcome.winners[0] as 's0' | 's1']]++;
      won[second.outcome.winners[0]]++;
      for (const seat of ['s0', 's1']) assert.equal(await page.getByTestId(`standing-wins-${seat}`).textContent(), String(won[seat]), seat);
      if (process.env.BGC_END_SHOTS) await page.screenshot({ path: join(process.env.BGC_END_SHOTS, 'wins.png') });
      assert.equal(await page.getByTestId('summary-swap').count(), 1);
      await withKit(page);

      // As an earlier version of the shell stored them.
      const { tableId: old } = await kit(page, 'startLocalTable', { linkToken, seats: 2, nickname: 'Ada' });
      await inStore(page, 'tables', `(tables) => (tables.get('${old}').onsuccess = (e) => { const t = e.target.result; delete t.rec.options; tables.put(t, '${old}'); })`);
      await inStore(page, 'games', `(games) => (games.getAll().onsuccess = (e) => { const [g] = e.target.result; delete g.options; games.put(g, g.versionId); })`);
      await page.goto(`${stack.shellUrl}/t/${old}`);
      await waitYourTurn(page);
      await playOne(page);
      await withKit(page);
      assert.deepEqual((await kit(page, 'localApi', 'GET', `/tables/${old}`)).changedOptions, []);
      assert.deepEqual(errors, []);
    } finally {
      await b.close();
    }
  });
});

if (part('storage')) test("a view that fails after the player's move leaves the bots to move, and the table catches up", async () => {
  await withStack(async (stack) => {
    // Only in a browser, as above: the host's own checks let the game in.
    const { linkToken } = await publish(stack, 'blink', { 'rules.js': rules({ view: `(() => { if (a.state.turn === 1 && typeof new Error().stack !== 'string') throw new Error('no view'); return null; })()` }) });
    const b = await browser();
    try {
      const page = await (await b.newContext()).newPage();
      const tableId = await start(page, stack, linkToken);
      await page.frameLocator('iframe[data-testid=game-frame]').getByRole('button').first().click();
      await confirmMove(page);
      await waitSeq(page, 2);
      await waitYourTurn(page);
      assert.equal(((await stored(page, tableId)).rec as MatchRecord).seq, 2);
    } finally {
      await b.close();
    }
  });
});

if (part('storage')) test("a player's figure is theirs at a table on the device, and changes there too", async () => {
  await withStack(async (stack) => {
    const { linkToken } = await push(stack, `${root}/packages/games/hex`);
    const b = await browser();
    try {
      const page = await (await b.newContext({ reducedMotion: 'reduce' })).newPage();
      const errors = watch(page);
      await page.goto(stack.shellUrl);
      await page.evaluate(() => localStorage.setItem('bgc:figure', 'vigil'));
      await withKit(page);
      const { tableId } = await kit(page, 'startLocalTable', { linkToken, seats: 2, nickname: 'Ada' });
      await page.goto(`${stack.shellUrl}/t/${tableId}`);
      const board = page.frameLocator('iframe[data-testid=game-frame]');
      await board.locator('.figure[data-figure=vigil]').waitFor();
      await page.locator('[aria-controls=table-drawer]').click();
      await page.getByTestId('change-figure').click();
      await page.getByTestId('figure-ante').click();
      await board.locator('.figure[data-figure=ante]').waitFor();
      assert.equal(await board.locator('.figure[data-figure=vigil]').count(), 0);
      assert.deepEqual(errors, []);
    } finally {
      await b.close();
    }
  });
});

if (part('storage')) test('a question whose answerers are a secret is asked, answered and closed on the device, among bots', async () => {
  // Each player in turn puts a tile down and the other two are asked. The player here always has a choice, and s1 never does.
  const asks = `globalThis.__bgc = (op, json) => {
    const { state: s, seat, seats } = JSON.parse(json);
    const by = (s) => s.seats[s.round % 3];
    const status = (s) => {
      const activeSeats = s.round > 3 ? [] : s.open ? s.seats.filter((x) => x !== by(s) && !s.said.includes(x)) : [by(s)];
      return { activeSeats, ...(s.open ? { asking: true, choosing: activeSeats.filter((x) => x !== 's1') } : {}), outcome: s.round > 3 ? { winners: ['s0'] } : null };
    };
    const moves = () => (!status(s).activeSeats.includes(seat) ? [] : !s.open ? ['put'] : seat === 's1' ? ['pass'] : ['pass', 'take']);
    const run = () => {
      if (op === 'setup') return { seats, round: 0, open: false, said: [] };
      if (op === 'status') return status(s);
      if (op === 'view') return { ...status(s), view: { round: s.round, open: s.open }, legalMoves: moves() };
      if (op === 'bot') return moves()[0];
      if (op === 'abandon') return s;
      if (op !== 'apply') return op === 'secrets' ? [] : {};
      if (!s.open) return { ok: true, legal: true, reveal: true, state: { ...s, open: true, said: [] }, events: [] };
      const said = [...s.said, seat];
      return { ok: true, legal: true, reveal: true, state: said.length < 2 ? { ...s, said } : { ...s, open: false, said: [], round: s.round + 1 }, events: [] };
    };
    return JSON.stringify(run());
  };`;
  await withStack(async (stack) => {
    const { linkToken } = await publish(stack, 'asks', { 'rules.js': asks }, 3);
    const b = await browser();
    try {
      const page = await (await b.newContext({ reducedMotion: 'reduce' })).newPage();
      const errors = watch(page);
      const tableId = await start(page, stack, linkToken);
      const board = page.frameLocator('iframe[data-testid=game-frame]');
      // It puts one down, answers the two bots' tiles, and puts another down.
      for (const [move, after] of [['put', 3], ['take', 5], ['pass', 6], ['put', 8]] as const) {
        await waitYourTurn(page);
        await board.getByRole('button', { name: move }).click();
        await confirmMove(page);
        await waitSeq(page, after);
      }
      await page.getByTestId('post-game-summary').waitFor();
      const { rec } = await stored(page, tableId);
      assert.deepEqual(rec.log.map((e: { kind?: string }) => e.kind ?? 'move'), Array.from({ length: 8 }, (_, i) => (i % 2 ? 'answers' : 'move')));
      assert.equal(rec.held, undefined);
      assert.deepEqual(errors, []);
    } finally {
      await b.close();
    }
  });
});
