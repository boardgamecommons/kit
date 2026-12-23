// Game options on the host (issue 116): what a version declares, what a table chose, who is told, and what a wrong value gets.
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import type { GameOption, OptionRun } from '@boardgamecommons/core';
import { versionAnalytics } from '../src/analytics.ts';
import { handleApi, type ApiCtx } from '../src/api.ts';
import { nodeDb } from '../src/catalog-node.ts';
import { catalogOn, type Db } from '../src/catalog.ts';

const options: GameOption[] = [
  { id: 'size', label: 'Board size', kind: 'range', min: 7, max: 13, step: 2, default: 11 },
  { id: 'swap', label: 'Swap rule', kind: 'switch', default: true, seats: [2] },
];
const manifest = {
  id: 'g', version: '1.0.0', name: 'G', minSeats: 2, maxSeats: 3, license: 'MIT', assets: { license: 'CC0-1.0' },
  ai: { art: 'none', audio: 'none', text: 'none', code: 'none' }, options,
};

async function withHost(fn: (h: {
  db: Db & { close(): void };
  catalog: ReturnType<typeof catalogOn>;
  call(method: string, path: string, body?: unknown): Promise<{ status: number; body: any }>;
  inits: any[];
  admitted: OptionRun[][];
  reopen(): ReturnType<typeof catalogOn>;
}) => Promise<void>) {
  const dir = mkdtempSync(join(tmpdir(), 'bgc-options-'));
  const db = nodeDb(join(dir, 'catalog.sqlite'));
  const inits: any[] = [];
  const admitted: OptionRun[][] = [];
  const ctx: ApiCtx = {
    catalog: catalogOn(db),
    bucket: { put: async () => {} },
    room: async (_id, op, body) => {
      if (op === 'init') inits.push(body);
      return { status: 200, body: {} };
    },
    admit: async (_rules, _seats, runs) => {
      admitted.push(runs);
      return { problems: [], moves: 0, matches: runs.length };
    },
    shellUrl: 'https://shell.example',
    sandboxUrl: 'https://frames.example',
    budget: { maxRooms: 50, maxBundleBytes: 10_000 },
    analyticsStaleMs: 60_000,
  };
  try {
    await fn({
      db, catalog: ctx.catalog, inits, admitted, reopen: () => catalogOn(db),
      call: async (method, path, body) => {
        const res = await handleApi(new Request(`https://shell.example/api/v1/${path}`, { method, body: body === undefined ? undefined : JSON.stringify(body) }), ctx);
        return { status: res.status, body: await res.json() };
      },
    });
  } finally {
    db.close();
    rmSync(dir, { recursive: true, force: true });
  }
}

const publish = (extra: object = {}) => ({ manifest: { ...manifest, ...extra }, files: { 'rules.js': Buffer.from('x').toString('base64') } });

test('a table keeps every option it was set up with, and says only what it changed', async () => {
  await withHost(async ({ call, inits, admitted, catalog }) => {
    const pub = await call('POST', 'publish', publish());
    assert.equal(pub.status, 200, JSON.stringify(pub.body));
    assert.ok(admitted[0].some((r) => r.options?.size === 13) && admitted[0].some((r) => r.options?.swap === false), 'admission plays every value of every option');
    assert.ok(admitted[0].some((r) => r.options?.size === 9));
    const { linkToken } = pub.body;
    assert.deepEqual((await call('GET', `links/${linkToken}`)).body.options, options);

    const plain = (await call('POST', 'tables', { linkToken, seats: 2 })).body.tableId;
    assert.deepEqual(inits.at(-1).options, { size: 11, swap: true }, 'a table that said nothing stores the defaults it was played with');
    assert.deepEqual((await call('GET', `tables/${plain}`)).body.changedOptions, []);

    const changed = (await call('POST', 'tables', { linkToken, seats: 2, options: { size: 13 } })).body.tableId;
    assert.deepEqual(inits.at(-1).options, { size: 13, swap: true });
    assert.deepEqual(JSON.parse(catalog.table(changed)!.options!), { size: 13, swap: true });
    assert.deepEqual((await call('GET', `tables/${changed}`)).body.changedOptions, [{ id: 'size', label: 'Board size', value: 13, text: '13' }]);

    // Its rematch is the same game.
    const { token } = (await call('POST', `tables/${changed}/join`, { nickname: 'Maya' })).body;
    await call('POST', `tables/${changed}/join`, { nickname: 'Alex' });
    catalog.recordMoves(changed, 4, ['s0'], Date.now());
    const next = (await call('POST', `tables/${changed}/rematch`, { token })).body.tableId;
    assert.deepEqual(inits.at(-1).options, { size: 13, swap: true });
    assert.equal((await call('GET', `tables/${next}`)).body.changedOptions[0].text, '13');
  });
});

test('an unknown or out-of-range option is refused with a sentence that names it, and no table is made', async () => {
  await withHost(async ({ call, inits, catalog }) => {
    const { linkToken } = (await call('POST', 'publish', publish())).body;
    const refused = async (options: unknown, seats = 2) => {
      const r = await call('POST', 'tables', { linkToken, seats, options });
      assert.equal(r.status, 400);
      return r.body.error;
    };
    assert.equal(await refused({ sise: 13 }), 'This game has no option called "sise".');
    assert.equal(await refused({ size: 99 }), 'Board size (size) must be a whole number from 7 to 13 in steps of 2, not 99.');
    assert.equal(await refused({ swap: 'no' }), 'Swap rule (swap) must be true or false, not "no".');
    assert.equal(await refused({ swap: false }, 3), 'Swap rule (swap) can only be changed with 2 players, not 3.');
    assert.equal(inits.length, 0);
    assert.equal(catalog.tableCount(), 0);
  });
});

test('a field the Kit does not know is neither stored nor served', async () => {
  await withHost(async ({ call }) => {
    const { linkToken } = (await call('POST', 'publish', publish({ options: options.map((o) => ({ ...o, note: 'x' })) }))).body;
    assert.deepEqual((await call('GET', `links/${linkToken}`)).body.options, options);
  });
});

test('a version with a badly declared option is refused, and one with none takes none', async () => {
  await withHost(async ({ call, inits }) => {
    const bad = await call('POST', 'publish', publish({ options: [{ ...options[0], default: 8 }] }));
    assert.equal(bad.status, 400);
    assert.match(bad.body.error, /"size".*default 8/);
    const { linkToken } = (await call('POST', 'publish', publish({ options: undefined }))).body;
    assert.deepEqual((await call('GET', `links/${linkToken}`)).body.options, []);
    assert.equal((await call('POST', 'tables', { linkToken, seats: 2, options: { size: 7 } })).body.error, 'This game has no option called "size".');
    assert.equal((await call('POST', 'tables', { linkToken, seats: 2 })).status, 200);
    assert.ok(!('options' in inits.at(-1)), 'its record is what it was before options');
  });
});

test('a catalogue from before options opens, and its versions and tables have none', async () => {
  await withHost(async ({ call, db, catalog, reopen }) => {
    const { linkToken } = (await call('POST', 'publish', publish({ options: undefined }))).body;
    const { tableId } = (await call('POST', 'tables', { linkToken, seats: 2 })).body;
    db.exec('ALTER TABLE versions DROP COLUMN options; ALTER TABLE tables DROP COLUMN options;');
    const again = reopen();
    assert.equal(again.table(tableId)!.options, null);
    assert.equal(again.version(again.table(tableId)!.version_id)!.options, null);
    assert.deepEqual((await call('GET', `tables/${tableId}`)).body.changedOptions, []);
    assert.deepEqual(versionAnalytics(catalog, again.version(again.table(tableId)!.version_id)!, Date.now(), 60_000).byOption, []);
  });
});

test('results are split by the value each finished match was played with, only where its players could choose', async () => {
  await withHost(async ({ call, catalog }) => {
    const { linkToken, versionId } = (await call('POST', 'publish', publish())).body;
    const play = async (seats: number, options: object, moves: number, winner: string | null) => {
      const { tableId } = (await call('POST', 'tables', { linkToken, seats, options })).body;
      if (winner) catalog.recordMoves(tableId, moves, [winner], Date.now());
    };
    await play(2, {}, 10, 's0');
    await play(2, { size: 13 }, 30, 's1');
    await play(2, { size: 13, swap: false }, 40, 's1');
    await play(3, { size: 13 }, 50, 's2');
    await play(2, { size: 7 }, 0, null); // not finished, so not a result
    const [size, swap] = versionAnalytics(catalog, catalog.version(versionId)!, Date.now(), 60_000).byOption;
    assert.deepEqual(size.values.map((v) => [v.text, v.default, v.matches, v.medianMoves]), [['11', true, 1, 10], ['13', false, 3, 40]]);
    assert.deepEqual(size.values[1].winRateBySeat.map((s) => [s.seat, s.matches, s.wins]), [['s0', 3, 0], ['s1', 3, 2], ['s2', 1, 1]]);
    assert.deepEqual(swap.values.map((v) => [v.text, v.matches]), [['On', 2], ['Off', 1]], 'three players could not choose, so their match is not counted');
  });
});
