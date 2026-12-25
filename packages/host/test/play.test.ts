// Each Reference game published and played to its end through the API Worker, with nothing standing in for the rules.
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import { join, resolve } from 'node:path';
import { Miniflare, Response as MfResponse } from 'miniflare';
import { bundleGame } from '../../cli/src/bundle.ts';
import { workerModules } from './worker.ts';

const root = resolve(import.meta.dirname, '../../..');
const host = async (entry: string) => new Miniflare({
  host: '127.0.0.1',
  port: 0,
  name: 'bgc-host-api',
  ...(await workerModules(entry)),
  compatibilityDate: '2026-07-01',
  compatibilityFlags: ['nodejs_compat'],
  durableObjects: { CATALOG: { className: 'Catalog', useSQLite: true }, ROOMS: { className: 'MatchRoom', useSQLite: true } },
  r2Buckets: ['BUNDLES'],
  bindings: { SHELL_URL: 'https://play.test', FRAMES_URL: 'https://frames.test', ADMIN_SECRET: 'admin-secret' },
  serviceBindings: { TELEMETRY: { name: 'bgc-host-api', entrypoint: 'TelemetryEntrypoint' }, ASSETS: async () => new MfResponse('shell') },
});
const mf = await host('src/api.ts');
after(() => mf.dispose());

const client = (url: URL) => async (method: string, path: string, body?: unknown, bearer?: string) => {
  const res = await fetch(new URL(path, url), { method, headers: bearer ? { authorization: `Bearer ${bearer}` } : {}, body: body === undefined ? undefined : JSON.stringify(body) });
  return { status: res.status, body: (await res.json()) as any };
};
const url = await mf.ready;
const call = client(url);

/** Publishes a Reference game, as a new Designer unless given a token. */
async function push(to: typeof call, name: string, token?: string) {
  const dir = join(root, 'packages/games', name);
  const { manifest, files } = await bundleGame(dir);
  const { minSeats, maxSeats } = (await import(join(dir, 'src/index.ts'))).default;
  token ??= (await to('POST', '/api/v1/designers', { name }, 'admin-secret')).body.token as string;
  return to('POST', '/api/v1/publish', {
    manifest: { licence: 'MIT', assetLicences: ['CC0-1.0'], ...manifest, minSeats, maxSeats },
    files: Object.fromEntries(Object.entries(files).map(([p, b]) => [p, Buffer.from(b).toString('base64')])),
  }, token);
}
async function publish(to: typeof call, name: string) {
  const pub = await push(to, name);
  assert.equal(pub.status, 200, JSON.stringify(pub.body));
  return pub.body.linkToken as string;
}

for (const [name, seats] of [['hearts', 4], ['hex', 2], ['terraces', 2], ['go', 2], ['reversi', 2], ['chess', 2], ['xiangqi', 2], ['shogi', 2], ['draughts', 2], ['backgammon', 2], ['spades', 4], ['cribbage', 2], ['euchre', 4], ['five-hundred', 4], ['crokinole', 2], ['dominoes', 3], ['oh-hell', 7], ['bridge', 4], ['millrace', 4], ['gin-rummy', 2]] as const) {
  test(`${name} passes admission and plays a match on the hosted host`, async () => {
    const t = performance.now();
    const linkToken = await publish(call, name);
    console.log(`${name}: published in ${((performance.now() - t) / 1000).toFixed(1)} s`);

    // One human and bots: the human plays its first legal move each turn until the match ends.
    const { body: table } = await call('POST', '/api/v1/tables', { linkToken, seats, bots: Array.from({ length: seats - 1 }, (_, i) => i + 1) });
    const seat = (await call('POST', `/api/v1/tables/${table.tableId}/join`, { nickname: 'a' })).body;
    const ws = new WebSocket(`${String(url).replace('http', 'ws')}api/v1/tables/${table.tableId}/ws?token=${seat.token}`);
    let moves = 0;
    const outcome = await new Promise<any>((done, fail) => {
      let answered = -1;
      ws.addEventListener('close', () => fail(new Error('the socket closed')));
      ws.addEventListener('message', (e) => {
        const m = JSON.parse(String(e.data));
        if (m.t === 'error') return fail(new Error(m.error));
        if (m.t !== 'frame') return;
        if (m.frame.outcome) return done(m.frame.outcome);
        if (!m.frame.legalMoves.length || m.frame.seq <= answered) return;
        answered = m.frame.seq;
        ws.send(JSON.stringify({ t: 'move', move: m.frame.legalMoves[0], clientMoveId: `m${moves++}` }));
      });
    });
    ws.close();
    assert.ok(Array.isArray(outcome.winners));
    console.log(`${name}: ${moves} human moves to an outcome`);
  });
}

// workerd carries at most 32 MiB in one call between entrypoints, and stores a string like this in two bytes a character.
test('rules near the size limit reach admission, and are refused for what they are', async () => {
  const designer = (await call('POST', '/api/v1/designers', { name: 'big' }, 'admin-secret')).body;
  // Both at once: the second waits its turn, unread, instead of adding to what the first holds.
  const answers = await Promise.all(['big', 'bigger'].map((id) => call('POST', '/api/v1/publish', {
    manifest: { id, name: 'Big', version: '1.0.0', minSeats: 2, maxSeats: 2, licence: 'MIT', assetLicences: ['CC0-1.0'], hostProtocol: 1, ai: { art: 'none', audio: 'none', text: 'none', code: 'none' } },
    files: { 'rules.js': Buffer.from(`/* \u20ac ${'x'.repeat(17 << 20)} */ 1;`).toString('base64') },
  }, designer.token)));
  for (const { status, body } of answers) {
    assert.equal(status, 422, JSON.stringify(body).slice(0, 300));
    assert.match(body.error, /memory limit|not a function/);
  }
});

test("a host that fails says so, and the next try works", async () => {
  const flaky = await host('test/fixtures/flaky.ts');
  try {
    const call = client(await flaky.ready);
    const { token } = (await call('POST', '/api/v1/designers', { name: 'a' }, 'admin-secret')).body;
    const refused = await push(call, 'terraces', token);
    assert.deepEqual([refused.status, refused.body.error], [503, 'The host could not check this version. Try again.']);
    const { linkToken } = (await push(call, 'terraces', token)).body;
    const start = () => call('POST', '/api/v1/tables', { linkToken, seats: 2, bots: [1] });
    const { status, body } = await start();
    assert.deepEqual([status, body.error], [503, 'The host could not load this game. Try again.']);
    assert.equal((await start()).status, 200);
  } finally {
    await flaky.dispose();
  }
});
