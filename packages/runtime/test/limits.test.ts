// How fast one visitor may act on the hosted host (boardgamecommons#97): the call after a limit is refused with a wait,
// other visitors play on, the window reopens, and no address is ever stored.
import { test, mock } from 'node:test';
import assert from 'node:assert/strict';
import { handleApi, type ApiCtx } from '../src/api.ts';
import { catalogOn } from '../src/catalog.ts';
import { nodeDb } from '../src/catalog-node.ts';
import { addressHash, rateLimits } from '../src/limits.ts';

const NOON = Date.UTC(2026, 11, 24, 12);
const admin = { authorization: 'Bearer secret' };

function host(t: { after(fn: () => void): void; mock: typeof mock }) {
  t.mock.timers.enable({ apis: ['Date'], now: NOON });
  const db = nodeDb(':memory:');
  t.after(() => db.close());
  const catalog = catalogOn(db);
  for (const [game, link] of [['g', 'link1'], ['h', 'link2']])
    catalog.addVersion({ version_id: `${game}@1.0.0+d`, game_id: game, semver: '1.0.0', name: game, digest: 'd', ui: null, min_seats: 2, max_seats: 6, ai: null }, link);
  const ctx: ApiCtx = {
    catalog,
    bucket: { put: async () => {} },
    room: async (_id, op) => ({ status: 200, body: op === 'bots' ? { bots: [] } : {} }),
    admit: async () => ({ problems: [], moves: 0, matches: 0 }),
    shellUrl: 'https://shell.example',
    sandboxUrl: 'https://frames.example',
    budget: { maxRooms: 100_000, maxBundleBytes: 100 },
    analyticsStaleMs: 60_000,
    hosted: { adminSecret: 'secret' },
  };
  const post = async (address: string | null, path: string, body: unknown, headers: Record<string, string> = {}) => {
    const res = await handleApi(new Request(`https://shell.example/api/v1/${path}`, { method: 'POST', headers, body: JSON.stringify(body) }), { ...ctx, address });
    return { status: res.status, retryAfter: res.headers.get('retry-after'), body: (await res.json()) as any };
  };
  const setRates = async (rates: object) => assert.equal((await post(null, 'limits', { monthlyTables: 100_000, testersPerLink: 100_000, rates }, admin)).status, 200);
  const table = async (seats = 2) => (await post('192.0.2.200', 'tables', { linkToken: 'link1', seats, testerId: `maker-${Math.random()}` }, admin)).body.tableId as string;
  const seatAt = async (tableId: string, testerId: string) => (await post('192.0.2.200', `tables/${tableId}/join`, { nickname: testerId, testerId }, admin)).body.token as string;
  return { db, catalog, ctx, post, setRates, table, seatAt };
}

test('each action refuses the call after its limit, leaves another visitor alone, and opens again', async (t) => {
  const h = host(t);
  await h.setRates(Object.fromEntries(['tables', 'joins', 'reports', 'feedback', 'waitlist', 'recovery'].map((a) => [a, { browser: 2, seconds: 600 }])));
  let n = 0;
  /** One call by `who`, always on a table of its own, so only the visitor's own limit can refuse it. */
  const acts: Record<string, (who: string) => Promise<{ status: number; retryAfter: string | null; body: any }>> = {
    tables: (who) => h.post('192.0.2.1', 'tables', { linkToken: 'link1', seats: 2, testerId: who }),
    rematch: async (who) => {
      const id = await h.table();
      const token = await h.seatAt(id, who);
      h.catalog.recordMoves(id, 9, ['s0'], Date.now());
      return h.post('192.0.2.1', `tables/${id}/rematch`, { token });
    },
    joins: async (who) => h.post('192.0.2.1', `tables/${await h.table()}/join`, { nickname: who, testerId: who }),
    reports: async (who) => {
      const id = await h.table();
      return h.post('192.0.2.1', `tables/${id}/reports`, { token: await h.seatAt(id, who), category: 'rules', note: 'Odd score' });
    },
    feedback: async (who) => {
      const id = await h.table();
      const token = await h.seatAt(id, who);
      h.catalog.recordMoves(id, 9, ['s0'], Date.now());
      return h.post('192.0.2.1', `tables/${id}/feedback`, { token, rating: 5 });
    },
    waitlist: (who) => h.post('192.0.2.1', 'waitlist', { contact: `p${n++}@example.com`, tier: 'host_pass', testerId: who }),
    recovery: async (who) => {
      const id = await h.table();
      return h.post('192.0.2.1', `tables/${id}/reclaim-token`, { token: await h.seatAt(id, who) });
    },
  };
  for (const [action, act] of Object.entries(acts)) {
    const maya = `maya-${action}`;
    for (let i = 0; i < 2; i++) assert.ok((await act(maya)).status < 300, `${action} ${i + 1} is inside the limit`);
    t.mock.timers.tick(60_000);
    const over = await act(maya);
    assert.equal(over.status, 429, `${action} past the limit`);
    assert.equal(over.retryAfter, '540', `${action} says when to come back`);
    assert.equal(over.body.code, 'RATE_LIMITED');
    assert.match(over.body.error, /^Too many .+ in a short time\. Please try again in 9 minutes\.$/);
    assert.ok((await act(`leo-${action}`)).status < 300, `${action}: another visitor at the same address is unaffected`);
    t.mock.timers.tick(539_000);
    assert.equal((await act(maya)).status, 429, `${action} stays shut to the end, and refusals do not extend it`);
    t.mock.timers.tick(1_000);
    assert.ok((await act(maya)).status < 300, `${action} opens again`);
  }
});

test('new browser ids do not get a script past its address, nor new addresses past the link', async (t) => {
  const h = host(t);
  await h.setRates({ tables: { address: 3, link: 5 } });
  let n = 0;
  const start = (address: string | null, linkToken = 'link1') => h.post(address, 'tables', { linkToken, seats: 2, testerId: `fresh-${n++}` });
  // An IPv6 home holds a whole /64.
  for (const a of ['2001:db8:0:1::1', '2001:db8:0:1::2', '2001:DB8:0000:1:ffff::3']) assert.equal((await start(a)).status, 200);
  assert.equal((await start('2001:db8:0:1:aaaa::4')).status, 429);
  assert.equal((await start('2001:db8:0:2::1')).status, 200, 'the next network is someone else');
  assert.equal((await start('192.0.2.7')).status, 200);
  assert.equal((await start('192.0.2.8')).status, 429, 'the link is at its limit');
  assert.equal((await start('192.0.2.8', 'link2')).status, 200, 'another game is unaffected');
  for (let i = 0; i < 3; i++) assert.equal((await start(null, 'link2')).status, 200);
  assert.equal((await start(null, 'link2')).status, 429, 'callers with no address share one count');
});

test('six people at one address start a table and play an evening of rematches', async (t) => {
  const h = host(t);
  await h.post(null, 'limits', { monthlyTables: 100_000, testersPerLink: 100_000 }, admin); // the visitor limits stay at their defaults
  const people = ['Ana', 'Ben', 'Cy', 'Di', 'Eli', 'Flo'];
  // Five such groups share the address, as in a games cafe, and each plays twelve games in the hour.
  for (let group = 0; group < 5; group++) {
    const made = await h.post('192.0.2.1', 'tables', { linkToken: 'link1', seats: 6, testerId: `${group}-Ana` });
    assert.equal(made.status, 200);
    let tableId = made.body.tableId;
    let last: string[] = [];
    for (let game = 0; game < 12; game++) {
      const tokens: string[] = [];
      for (const [i, p] of people.entries()) {
        const joined = await h.post('192.0.2.1', `tables/${tableId}/join`, { nickname: p, testerId: `${group}-${p}`, from: last[i] });
        assert.equal(joined.status, 200, `group ${group}, game ${game}, ${p}: ${joined.body.error}`);
        tokens.push(joined.body.token);
      }
      h.catalog.recordMoves(tableId, 40, ['s0'], Date.now());
      const next = await Promise.all(tokens.map((token) => h.post('192.0.2.1', `tables/${tableId}/rematch`, { token })));
      for (const r of next) assert.equal(r.status, 200, r.body.error);
      tableId = next[0].body.tableId;
      last = tokens;
    }
  }
});

test('a recovery link always opens its seat, whatever others at the address have guessed', async (t) => {
  const h = host(t);
  await h.setRates({ recovery: { address: 2 } });
  const id = await h.table();
  const { body: link } = await h.post('192.0.2.9', `tables/${id}/reclaim-token`, { token: await h.seatAt(id, 'maya') });
  const guess = () => h.post('192.0.2.1', `tables/${id}/reclaim`, { token: 'nope' });
  assert.deepEqual([(await guess()).status, (await guess()).status, (await guess()).status], [403, 403, 429]);
  assert.equal((await h.post('192.0.2.1', `tables/${id}/reclaim`, { code: 'AAA-AAA' })).status, 429);
  assert.equal((await h.post('192.0.2.1', `tables/${id}/reclaim`, { token: link.reclaimToken })).status, 200);
});

test('the admin and a Designer are exempt, and only the admin changes the numbers', async (t) => {
  const h = host(t);
  await h.setRates({ tables: { browser: 0 } });
  const start = (headers?: Record<string, string>) => h.post('192.0.2.1', 'tables', { linkToken: 'link1', seats: 2, testerId: 'x' }, headers);
  assert.equal((await start()).status, 429);
  assert.equal((await start({ authorization: 'Bearer made-up' })).status, 429);
  assert.equal((await start(admin)).status, 200);
  const { body: designer } = await h.post(null, 'designers', { name: 'Ada' }, admin);
  assert.equal((await start({ authorization: `Bearer ${designer.token}` })).status, 200);

  assert.equal((await h.post(null, 'limits', { rates: { tables: { browser: 9 } } })).status, 403);
  for (const bad of [null, [], { dice: {} }, { tables: 3 }, { tables: { ip: 3 } }, { tables: { browser: -1 } }, { tables: { browser: 1.5 } }, { tables: { seconds: 0 } }, { tables: { seconds: 86_401 } }, { constructor: {} }])
    assert.equal((await h.post(null, 'limits', { monthlyTables: 7, rates: bad }, admin)).status, 400, JSON.stringify(bad));
  assert.notEqual(h.catalog.setting('monthly_table_limit'), '7', 'a refused change saves none of it');
  const { body: changed } = await h.post(null, 'limits', { rates: { tables: { browser: 9 }, chat: { seconds: 30 } } }, admin);
  assert.equal(changed.rates.tables.browser, 9);
  const { body: again } = await h.post(null, 'limits', { rates: { tables: { address: 11 } } }, admin);
  assert.deepEqual([again.rates.tables.browser, again.rates.tables.address, again.rates.chat.seconds], [9, 11, 30], 'numbers not sent stay');
  assert.deepEqual(rateLimits(h.catalog), again.rates);
});

test('no address or browser id is stored with the counts, and each day has a new secret', async (t) => {
  const h = host(t);
  await h.post('192.0.2.77', 'waitlist', { contact: 'a@example.com', tier: 'host_pass', testerId: 'browser-abc' });
  const dump = () => JSON.stringify([h.db.all('SELECT * FROM visits'), h.db.all('SELECT * FROM settings')]);
  assert.equal(h.db.all('SELECT * FROM visits').length, 3);
  assert.doesNotMatch(dump(), /192\.0\.2\.77|browser-abc/);
  const today = addressHash(h.catalog, '192.0.2.77');
  const secret = h.catalog.setting('visitor_secret');
  assert.equal(addressHash(h.catalog, '192.0.2.77'), today);
  t.mock.timers.tick(12 * 3_600_000);
  assert.notEqual(addressHash(h.catalog, '192.0.2.77'), today);
  assert.notEqual(h.catalog.setting('visitor_secret'), secret);
  assert.equal(h.db.all('SELECT * FROM visits').length, 0, "yesterday's counts go with yesterday's secret");
});

test('the Reference host has no strangers to limit', async (t) => {
  const h = host(t);
  await h.setRates({ tables: { browser: 0, address: 0, link: 0 } });
  const res = await handleApi(new Request('http://localhost/api/v1/tables', { method: 'POST', body: JSON.stringify({ linkToken: 'link1', seats: 2 }) }), { ...h.ctx, hosted: undefined });
  assert.equal(res.status, 200);
});
