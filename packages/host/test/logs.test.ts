// What both hosts log (boardgamecommons#100): enough to follow one request into its room, and never a token, a seed, a
// card, a name or a player's words. The game says every hand aloud in its errors, which is the likeliest way in.
import { after, test } from 'node:test';
import assert from 'node:assert/strict';
import { fork } from 'node:child_process';
import { once } from 'node:events';
import { createServer } from 'node:http';
import type { AddressInfo } from 'node:net';
import { mkdtempSync, readdirSync, rmSync } from 'node:fs';
import { DatabaseSync } from 'node:sqlite';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import type { Readable } from 'node:stream';
import { Miniflare, Response as MfResponse } from 'miniflare';
import { bundleGame } from '../../cli/src/bundle.ts';
import { ARMED, CARDS } from '../../../checks/fixtures/blurting/src/index.ts';
import { workerModules } from './worker.ts';

const root = resolve(import.meta.dirname, '../../..');
const ADMIN = 'admin-secret-9f2c';
const CHECK_KEY = 'chat-check-key-77aa';
const ADDRESS = '203.0.113.77';

type Running = { url: string; output(): string; tailed?(): string; stop(): Promise<void> };
const collect = (...streams: Readable[]) => {
  let text = '';
  for (const s of streams) s.on('data', (d) => (text += d));
  return () => text;
};

const HOSTS: Record<string, (dir: string, checkUrl: string) => Promise<Running>> = {
  async hosted(dir, checkUrl) {
    let output = () => '';
    // What Cloudflare itself keeps of each invocation: the lines logged, and any exception nothing caught, with its message.
    let tailed = '';
    const mf = new Miniflare({
      host: '127.0.0.1',
      port: 0,
      durableObjectsPersist: dir,
      handleRuntimeStdio: (out: Readable, err: Readable) => void (output = collect(out, err)),
      workers: [
        {
          name: 'bgc-host-api',
          tails: ['tail'],
          ...(await workerModules('src/api.ts')),
          compatibilityDate: '2026-07-01',
          compatibilityFlags: ['nodejs_compat'],
          durableObjects: { CATALOG: { className: 'Catalog', useSQLite: true }, ROOMS: { className: 'MatchRoom', useSQLite: true } },
          r2Buckets: ['BUNDLES'],
          bindings: { SHELL_URL: 'https://play.test', FRAMES_URL: 'https://frames.test', ADMIN_SECRET: ADMIN, CHAT_CHECK_KEY: CHECK_KEY, CHAT_CHECK_URL: checkUrl },
          serviceBindings: { TELEMETRY: { name: 'bgc-host-api', entrypoint: 'TelemetryEntrypoint' }, ASSETS: async () => new MfResponse('shell') },
        },
        {
          name: 'tail',
          modules: true,
          script: `export default { fetch: () => new Response(), async tail(events, env) {
            for (const { exceptions, logs } of events) if (exceptions.length || logs.length) await env.KEEP.fetch('http://keep', { method: 'POST', body: JSON.stringify({ exceptions, logs }) });
          } }`,
          serviceBindings: { KEEP: async (req: { text(): Promise<string> }) => ((tailed += `${await req.text()}\n`), new MfResponse()) },
        },
      ],
    });
    return { url: String(await mf.ready).replace(/\/$/, ''), output: () => `${output()}\n${tailed}`, tailed: () => tailed, stop: () => mf.dispose() };
  },
  async reference(dir, checkUrl) {
    const child = fork(join(import.meta.dirname, 'fixtures/reference-host.ts'), [dir, CHECK_KEY, checkUrl], { silent: true });
    const output = collect(child.stdout!, child.stderr!);
    const [{ url }] = (await Promise.race([once(child, 'message'), once(child, 'exit').then(() => assert.fail(output()))])) as [{ url: string }];
    return {
      url,
      output,
      async stop() {
        const closed = once(child, 'close');
        child.send('stop');
        await closed;
      },
    };
  },
};

/** Every row a host saved: its catalogue, its rooms, and what either keeps of them in JSON. */
function saved(dir: string): { table: string; row: Record<string, unknown> }[] {
  return readdirSync(dir, { recursive: true, encoding: 'utf8' }).filter((f) => f.endsWith('.sqlite')).flatMap((f) => {
    const db = new DatabaseSync(join(dir, f), { readOnly: true });
    try {
      const names = db.prepare("SELECT name FROM sqlite_master WHERE type = 'table' AND name NOT LIKE '\\_cf\\_%' ESCAPE '\\' AND name NOT LIKE 'sqlite\\_%' ESCAPE '\\'").all() as { name: string }[];
      return names.flatMap(({ name }) => (db.prepare(`SELECT * FROM "${name}"`).all() as Record<string, unknown>[]).map((row) => ({ table: name, row })));
    } finally {
      db.close();
    }
  });
}

for (const [kind, start] of Object.entries(HOSTS)) {
  test(`the ${kind} host's log follows a request into its room and holds nothing private`, { timeout: 120_000 }, async () => {
    const dir = mkdtempSync(join(tmpdir(), 'bgc-logs-'));
    after(() => rmSync(dir, { recursive: true, force: true, maxRetries: 5 }));
    const hosted = kind === 'hosted';
    // A chat checker that repeats everything it was sent, key and all: as an answer that isn't JSON, then as a failure.
    let checks = 0;
    const checker = createServer((req, res) => {
      let sent = '';
      req.on('data', (d) => (sent += d)).on('end', () => res.writeHead(checks++ ? 500 : 200).end(`${req.headers.authorization} said ${sent}`));
    });
    await new Promise<void>((done) => checker.listen(0, '127.0.0.1', done));
    after(() => (checker.closeAllConnections(), checker.close()));
    const host = await start(dir, `http://127.0.0.1:${(checker.address() as AddressInfo).port}`);
    const secrets = new Map<string, string>([[ADMIN, 'the admin secret'], [ADDRESS, 'an address'], [CHECK_KEY, 'the chat checker key']]);
    const keep = (value: string, what: string) => (secrets.set(value, what), value);
    let counters: Record<string, number> = {};
    try {
      const call = async (method: string, path: string, body?: unknown, headers: Record<string, string> = {}) => {
        const res = await fetch(`${host.url}/api/v1/${path}`, { method, headers: { 'cf-connecting-ip': ADDRESS, ...headers }, body: body === undefined ? undefined : JSON.stringify(body) });
        return { status: res.status, request: res.headers.get('x-bgc-request')!, body: (await res.json()) as any };
      };
      const as = (token: string) => ({ authorization: `Bearer ${token}` });

      const { manifest, files } = await bundleGame(join(root, 'checks/fixtures/blurting'));
      const designer = hosted ? keep((await call('POST', 'designers', { name: keep('Quillon Designer', 'a Designer') }, as(ADMIN))).body.token, 'a Designer token') : '';
      const pub = await call('POST', 'publish', {
        manifest: { ...manifest, minSeats: 3, maxSeats: 3, licence: 'MIT', assetLicences: ['CC0-1.0'] },
        files: Object.fromEntries(Object.entries(files).map(([p, b]) => [p, Buffer.from(b).toString('base64')])),
      }, designer ? as(designer) : {});
      assert.equal(pub.status, 200, JSON.stringify(pub.body));
      const link = keep(pub.body.linkToken, 'a game link token');
      const { tableId } = (await call('POST', 'tables', { linkToken: link, seats: 3, bots: [2], testerId: keep('browser-id-of-ondine', 'a browser id') })).body;

      const sit = async (nickname: string) => {
        const joined = await call('POST', `tables/${tableId}/join`, { nickname: keep(nickname, 'a nickname'), testerId: keep(`browser-id-of-${nickname}`, 'a browser id') });
        assert.equal(joined.status, 200);
        keep(joined.body.token, 'a seat token');
        return joined;
      };
      const [ondine, peregrine] = [await sit('Ondine'), await sit('Peregrine')];
      assert.match(ondine.request, /^[0-9a-f-]{36}$/);

      const open = async (token: string, request?: string) => {
        const ws = new WebSocket(`${host.url.replace('http', 'ws')}/api/v1/tables/${tableId}/ws?token=${token}`, { headers: request ? { 'x-bgc-request': request } : {} } as unknown as string[]);
        const inbox: any[] = [];
        const waiting: ((m: any) => void)[] = [];
        ws.addEventListener('message', (e) => {
          const m = JSON.parse(String(e.data));
          waiting.length ? waiting.shift()!(m) : inbox.push(m);
        });
        const next = async (t: string) => {
          for (;;) {
            const m = inbox.length ? inbox.shift() : await new Promise<any>((done) => waiting.push(done));
            if (m.t === t) return m;
          }
        };
        await new Promise((done, fail) => (ws.addEventListener('open', done), ws.addEventListener('error', () => fail(new Error('refused')))));
        return { ws, next, say: (m: object) => ws.send(JSON.stringify(m)) };
      };
      const upgrade = '11111111-2222-4333-8444-555555555555';
      const player = await open(ondine.body.token, upgrade);
      await player.next('frame');
      for (let i = 1; i <= ARMED; i++) {
        player.say({ t: 'move', move: { kind: 'ok' } });
        assert.equal((await player.next('frame')).frame.seq, i);
      }
      const safe = 'The game’s rules failed. Try again.';
      for (const move of ['refuse', 'throw']) {
        player.say({ t: 'move', move: { kind: move } });
        const error = (await player.next('error')).error;
        if (move === 'refuse') assert.match(error, /lantern-\d+-moth/, 'the mover gets the returned refusal');
        else assert.equal(error, safe, 'a thrown exception stays private');
      }
      player.say({ t: 'move', move: { kind: keep('a-made-up-move', 'a move') } });
      await player.next('error');
      player.say({ t: 'chat', text: keep('the heron flies at midnight', 'chat'), clientMessageId: 'c1' });
      await player.next('chat');
      player.say({ t: 'chat', text: keep('the otter answers at dawn', 'chat'), clientMessageId: 'c2' });
      await player.next('chat');
      player.say({ t: 'touch', at: { on: keep('touched-by-ondine', 'what a player touched') } });
      player.say({ t: 'knock', at: { on: keep('knocked by ondine', 'what a player touched') } }); // badly made
      assert.match((await player.next('error')).error, /touch/);

      // The same seat again, a second later: a reconnect.
      player.ws.close();
      const back = await open(ondine.body.token);
      await back.next('frame');

      // Every private thing in the places a client can put one.
      const stray = keep('deadbeefdeadbeefdeadbeefdeadbeef', 'a token in the wrong place');
      await assert.rejects(open(stray), 'a wrong token opens nothing');
      assert.equal((await call('GET', stray)).status, 404);
      assert.equal((await call('GET', `links/${stray}/${stray}`)).status, 404);
      assert.equal((await call('POST', `tables/${stray}/join`, { nickname: 'Ondine' })).status, 404);
      assert.equal((await call('POST', `tables/${tableId}/${stray}`, {})).status, 404);
      assert.notEqual((await call('GET', 'health', undefined, { 'x-bgc-request': stray })).request, stray);
      assert.equal((await call('POST', `tables/${tableId}/join`, { nickname: 'Peregrine' })).status, 409, 'the table is full');
      const recovery = (await call('POST', `tables/${tableId}/reclaim-token`, { token: peregrine.body.token })).body;
      keep(recovery.reclaimToken, 'a recovery token');
      keep(recovery.code, 'a recovery code');
      assert.equal((await call('POST', `tables/${tableId}/reclaim`, { code: 'ZZZZZZ' })).status, 403);
      assert.equal((await call('POST', `tables/${tableId}/reports`, { token: ondine.body.token, category: 'rules', note: keep('my cards were wrong', 'an issue report') })).status, 201);

      // The rules now fail at everything that shows the table, after the move is saved: at the socket, and at each call.
      back.say({ t: 'move', move: { kind: 'blind' } });
      assert.equal((await back.next('error')).error, safe);
      back.say({ t: 'sync' });
      assert.equal((await back.next('error')).error, safe);
      const blind = await open(peregrine.body.token);
      assert.equal((await blind.next('error')).error, safe);
      const frame = await call('GET', `tables/${tableId}/public-frame`);
      assert.deepEqual([frame.status, frame.body.error], [422, safe]);
      const vote = await call('POST', `tables/${tableId}/ballot`, { key: 'k', votes: [{ token: ondine.body.token, choice: 0 }] });
      assert.ok(vote.status >= 400 && vote.status < 500, String(vote.status));
      const left = await call('POST', `tables/${tableId}/leave`, { token: peregrine.body.token });
      assert.equal(left.status, 422, JSON.stringify(left.body));
      back.ws.close(1000);
      await once(back.ws, 'close');
      if (hosted) {
        const { body } = await call('GET', 'status', undefined, as(ADMIN));
        counters = Object.values(body.counters as Record<string, Record<string, number>>)[0];
      }
    } finally {
      await host.stop();
    }

    const rows = saved(dir);
    const seeds = rows.flatMap(({ row }) => (row.k === 'rec' || row.k === 'lobby' ? [JSON.parse(row.v as string)?.seed as string] : [])).filter(Boolean);
    assert.ok(seeds.length, 'the room saved a seed to look for');
    for (const seed of seeds) keep(seed, 'a seed');
    for (const { table, row } of rows) if (table === 'seats') keep(row.token as string, 'a seat token');
    for (const card of CARDS) keep(card, 'a card id');
    if (!hosted) counters = Object.fromEntries(rows.filter((r) => r.table === 'counters').map(({ row }) => [row.name, row.n])) as Record<string, number>;

    const output = host.output();
    assert.ok(!/(touched|knocked).by.ondine/.test(JSON.stringify(rows)), 'what a player touched was saved');
    assert.match(JSON.stringify(rows), /the otter answers at dawn/, 'chat is saved, so the line above had something to search');
    if (host.tailed) {
      assert.match(host.tailed(), /move-failed/, 'the tail heard the host');
      const thrown = host.tailed().split('\n').filter(Boolean).flatMap((l) => JSON.parse(l).exceptions);
      assert.deepEqual(thrown, [], 'nothing is left for Cloudflare to log in its own words');
    }
    for (const [value, what] of secrets) assert.ok(!output.toLowerCase().includes(value.toLowerCase()), `the log holds ${what}: ${output.split('\n').find((l) => l.toLowerCase().includes(value.toLowerCase()))}`);

    const lines = output.split('\n').filter((l) => l.startsWith('{')).map((l) => JSON.parse(l) as Record<string, any>);
    const of = (event: string) => lines.filter((l) => l.event === event);
    for (const event of ['request', 'socket-opened', 'socket-refused', 'move', 'move-refused', 'move-failed', 'rules-failed', 'bots-stalled', 'chat-not-checked'])
      assert.ok(of(event).length, `the log has a ${event} line, so the scan had something to find`);
    const stray = lines.filter((l) => l.event === 'request' && l.status === 404).map((l) => l.route);
    assert.ok(stray.includes('unknown'), `an address the host does not know is logged as unknown: ${stray}`);
    // One id from the socket's upgrade to what its moves did in the room.
    const upgraded = lines.filter((l) => l.request === '11111111-2222-4333-8444-555555555555');
    assert.deepEqual([...new Set(upgraded.map((l) => l.event))].sort(), ['bots-stalled', 'chat-not-checked', 'move', 'move-failed', 'move-refused', 'rules-failed', 'socket-opened']);
    assert.ok(upgraded.every((l) => l.table === upgraded[0].table && l.table), 'each names its table');
    assert.deepEqual(of('chat-not-checked').map((l) => [l.reason, l.status]), [['unreadable', undefined], ['status', 500]]);
    assert.equal(of('move').length, ARMED);
    assert.ok(of('rules-failed').some((l) => l.op === 'view'));
    // Counts reach the catalogue at most every ten seconds or as a socket closes.
    assert.deepEqual(counters, { failedMoves: 2, reconnects: 1, refusedJoins: 3, refusedMoves: 2 });
  });
}
