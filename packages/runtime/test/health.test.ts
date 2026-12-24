// GET health: well only when the catalogue, a room and the rules sandbox all answer.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { ROUTES, handleApi, type ApiCtx } from '../src/api.ts';
import { openCatalog } from '../src/catalog-node.ts';
import { fault, setLogLevel } from '../src/log.ts';
import { startStack } from '../src/stack.ts';

const ask = async (room: ApiCtx['room'], catalog = openCatalog(':memory:')) => {
  const res = await handleApi(new Request('http://host/api/v1/health'), { catalog, room, shellUrl: 'http://s', sandboxUrl: 'http://f' } as unknown as ApiCtx);
  return { status: res.status, body: await res.json() };
};

test('a running host is well, and an answer stands for a while', async () => {
  const dataDir = mkdtempSync(join(tmpdir(), 'bgc-health-'));
  const stack = await startStack({ dataDir });
  try {
    const res = await fetch(`${stack.apiUrl}/api/v1/health`);
    assert.deepEqual([res.status, await res.json()], [200, { ok: true, catalogue: true, room: true, rules: true }]);
  } finally {
    await stack.stop();
    rmSync(dataDir, { recursive: true, force: true, maxRetries: 5 });
  }
  let asked = 0;
  const catalog = openCatalog(':memory:');
  const room = async () => (asked++, { status: 200, body: { rules: true } });
  await Promise.all([ask(room, catalog), ask(room, catalog)]);
  await ask(room, catalog);
  assert.equal(asked, 1);
});

test('each part that fails is named, with a 503', async (t) => {
  t.mock.method(console, 'error', () => {});
  assert.deepEqual(await ask(async () => ({ status: 200, body: { rules: false } })), { status: 503, body: { ok: false, catalogue: true, room: true, rules: false } });
  assert.deepEqual(await ask(async () => { throw new Error('down'); }), { status: 503, body: { ok: false, catalogue: true, room: false, rules: null } });
  const catalog = openCatalog(':memory:');
  catalog.close();
  assert.deepEqual(await ask(async () => ({ status: 200, body: { rules: true } }), catalog), { status: 503, body: { ok: false, catalogue: false, room: true, rules: true } });
});

test('an error is logged by its class, code and place, never its message', () => {
  const e = Object.assign(new TypeError('hand: QS\n    at QS (rules.js:1:1)'), { code: 'SQLITE_FULL' });
  const { error, reason, at } = fault(e);
  assert.deepEqual([error, reason], ['TypeError', 'SQLITE_FULL']);
  assert.ok(at!.length && at!.every((l) => !l.includes('QS')), String(at));
  e.message = 'changed since';
  assert.equal(fault(e).at, undefined);
  assert.deepEqual(fault('QS'), { error: 'unknown' });
});

test('the log names every route the API has, and no other address', () => {
  const source = readFileSync(join(import.meta.dirname, '../src/api.ts'), 'utf8');
  assert.deepEqual([...ROUTES].sort(), [...source.matchAll(/^ +case '([A-Z]+ [^']+)'/gm)].map((m) => m[1]).sort());
});

test('an answer given again adds nothing to the log', async (t) => {
  setLogLevel('info');
  const lines: string[] = [];
  for (const level of ['info', 'error'] as const) t.mock.method(console, level, (line: string) => lines.push(JSON.parse(line).event));
  const catalog = openCatalog(':memory:');
  for (let i = 0; i < 3; i++) await ask(async () => ({ status: 200, body: { rules: false } }), catalog);
  assert.deepEqual(lines, ['unwell', 'request-failed']);
});

test('counts are shown for 30 days, even when nothing new is counted', () => {
  const catalog = openCatalog(':memory:');
  const day = 86_400_000;
  const now = Date.UTC(2027, 0, 31, 12);
  catalog.count({ failedMoves: 2 }, now - 30 * day);
  assert.equal(catalog.counters(now - day).length, 1);
  assert.deepEqual(catalog.counters(now), []);
});
