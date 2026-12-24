// The visitor limits (boardgamecommons#97) on the hosted host's own Workers: the address reaches the Catalog through the
// Worker, and chat and reactions count across every table a visitor sits at.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { join, resolve } from 'node:path';
import { Miniflare, Response as MfResponse } from 'miniflare';
import { bundleGame } from '../../cli/src/bundle.ts';
import { workerModules } from './worker.ts';

const root = resolve(import.meta.dirname, '../../..');

test('tables, chat and reactions are limited per visitor across tables, by the address Cloudflare gives', async () => {
  const mf = new Miniflare({
    name: 'bgc-host-api',
    ...(await workerModules('src/api.ts')),
    compatibilityDate: '2026-07-01',
    compatibilityFlags: ['nodejs_compat'],
    durableObjects: { CATALOG: { className: 'Catalog', useSQLite: true }, ROOMS: { className: 'MatchRoom', useSQLite: true } },
    r2Buckets: ['BUNDLES'],
    bindings: { SHELL_URL: 'https://play.test', FRAMES_URL: 'https://frames.test', ADMIN_SECRET: 'admin-secret' },
    serviceBindings: {
      TELEMETRY: { name: 'bgc-host-api', entrypoint: 'TelemetryEntrypoint' },
      ASSETS: async () => new MfResponse('shell'),
      TRANSCRIBE: async () => new MfResponse(JSON.stringify({ seconds: 1, words: [{ text: 'Hello', from: 0, to: 0.5 }] })),
    },
  });
  try {
    const call = async (address: string, path: string, body: unknown, bearer?: string) => {
      const res = await mf.dispatchFetch(`https://play.test/api/v1/${path}`, { method: 'POST', headers: { 'cf-connecting-ip': address, ...(bearer ? { authorization: `Bearer ${bearer}` } : {}) }, body: JSON.stringify(body) });
      return { status: res.status, retryAfter: res.headers.get('retry-after'), body: (await res.json()) as any };
    };
    const { body: ada } = await call('192.0.2.1', 'designers', { name: 'Ada' }, 'admin-secret');
    const bundled = await bundleGame(join(root, 'checks/fixtures/hostile'));
    const pub = await call('192.0.2.1', 'publish', {
      manifest: { ...bundled.manifest, minSeats: 2, maxSeats: 2, licence: 'MIT', assetLicences: ['CC0-1.0'], hostProtocol: 1 },
      files: Object.fromEntries(Object.entries(bundled.files).map(([p, b]) => [p, Buffer.from(b).toString('base64')])),
    }, ada.token);
    assert.equal(pub.status, 200, JSON.stringify(pub.body));

    const start = (address: string, testerId: string) => call(address, 'tables', { linkToken: pub.body.linkToken, seats: 2, testerId });
    /** Maya and Leo at a new table, each at an address of their own. */
    const sit = async () => {
      const { tableId } = (await start('192.0.2.50', `maker-${Math.random()}`)).body;
      const open = async (name: string, address: string) => {
        const { token } = (await call(address, `tables/${tableId}/join`, { nickname: name, testerId: name })).body;
        const res = await mf.dispatchFetch(`https://play.test/api/v1/tables/${tableId}/ws?token=${token}`, { headers: { upgrade: 'websocket', 'cf-connecting-ip': address, 'x-bgc-visitor': 'forged' } });
        const ws = res.webSocket!;
        const inbox: any[] = [];
        ws.addEventListener('message', (e) => inbox.push(JSON.parse(String(e.data))));
        ws.accept();
        /** Sends, and resolves with what this seat hears back of that kind. */
        return Object.assign(async (msg: { t: string }) => {
          inbox.length = 0;
          ws.send(JSON.stringify(msg));
          for (const end = Date.now() + 5000; Date.now() < end; await new Promise((r) => setTimeout(r, 10))) {
            const got = inbox.find((m) => m.t === msg.t || m.t === 'error');
            if (got) return got;
          }
          throw new Error(`no answer to ${JSON.stringify(msg)}`);
        }, { token, tableId });
      };
      return { maya: await open('maya', '192.0.2.1'), leo: await open('leo', '192.0.2.2') };
    };
    const [one, two] = [await sit(), await sit()];
    const rates = { chat: { browser: 2 }, reactions: { browser: 1 }, tables: { address: 1 } };
    assert.equal((await call('192.0.2.9', 'limits', { rates }, 'admin-secret')).status, 200);

    const say = (id: string) => ({ t: 'chat', text: 'hello', clientMessageId: id });
    assert.equal((await one.maya(say('m1'))).t, 'chat');
    assert.equal((await two.maya(say('m2'))).t, 'chat');
    const over = await two.maya(say('m3'));
    assert.equal(over.t, 'error');
    assert.equal(over.clientMessageId, 'm3');
    assert.match(over.error, /^Too many messages were sent in a short time\. Please try again in \d+ (seconds?|minutes?)\.$/);
    assert.equal((await two.leo(say('l1'))).t, 'chat', 'another player at the table is unaffected');

    const wave = { t: 'reaction', reaction: 'clap' };
    assert.equal((await one.maya(wave)).t, 'reaction');
    assert.match((await two.maya(wave)).error, /^Too many reactions/);
    assert.equal((await two.leo(wave)).t, 'reaction');

    assert.equal((await start('192.0.2.60', 'a')).status, 200);
    const refused = await start('192.0.2.60', 'b');
    assert.equal(refused.status, 429);
    assert.ok(Number(refused.retryAfter) > 3500, `Retry-After ${refused.retryAfter}`);
    assert.equal((await start('192.0.2.61', 'b')).status, 200);

    // Chat by address too: the room passes on the address its socket was opened from, whoever the browser says it is.
    assert.equal((await call('192.0.2.9', 'limits', { rates: { chat: { browser: 100, address: 2 } } }, 'admin-secret')).status, 200);
    assert.match((await one.maya(say('m4'))).error, /^Too many messages/);
    assert.equal((await one.leo(say('l2'))).t, 'chat');

    // A reported message reaches the host admin with what came before it, and nobody else (boardgamecommons#98).
    const { token: reporter, tableId } = one.maya;
    const report = await call('192.0.2.1', `tables/${tableId}/message-reports`, { token: reporter, messageId: 'l2' });
    assert.equal(report.status, 201, JSON.stringify(report.body));
    const read = async (bearer: string) => {
      const res = await mf.dispatchFetch('https://play.test/api/v1/message-reports', { headers: { authorization: `Bearer ${bearer}` } });
      return { status: res.status, body: (await res.json()) as any };
    };
    assert.equal((await read(ada.token)).status, 403, 'a Designer does not read players\' chat');
    const { reports } = (await read('admin-secret')).body;
    assert.equal(reports.length, 1);
    assert.deepEqual([reports[0].tableId, reports[0].by, reports[0].reported, reports[0].messages.at(-1).id], [tableId, 's0', 's1', 'l2']);
    assert.deepEqual(reports[0].seatNames, { s0: 'maya', s1: 'leo' });

    // A voice note (boardgamecommons#178) is counted before its recording is read, and a report keeps the recording.
    assert.equal((await call('192.0.2.9', 'limits', { rates: { voice: { browser: 1 } } }, 'admin-secret')).status, 200);
    const sound = Buffer.concat([Buffer.from('OggS'), Buffer.alloc(90_000, 7)]);
    const talk = async (who: { token: string }, id: string) => {
      const form = new FormData();
      form.set('note', JSON.stringify({ id, levels: [1], screams: [] }));
      form.set('file', new Blob([sound]));
      const packed = new Response(form);
      const res = await mf.dispatchFetch(`https://play.test/api/v1/tables/${tableId}/voice`, { method: 'POST', headers: { authorization: `Bearer ${who.token}`, 'content-type': packed.headers.get('content-type')!, 'cf-connecting-ip': '192.0.2.77' }, body: Buffer.from(await packed.arrayBuffer()) });
      return { status: res.status, body: (await res.json()) as any };
    };
    const said = await talk(one.leo, 'v1');
    assert.deepEqual(said, { status: 200, body: {} });
    const more = await talk(one.leo, 'v2');
    assert.equal(more.status, 429);
    assert.match(more.body.error, /^Too many voice notes/);
    assert.equal((await call('192.0.2.1', `tables/${tableId}/message-reports`, { token: reporter, messageId: 'v1' })).status, 201);
    assert.equal((await call('192.0.2.2', `tables/${tableId}/forget`, { token: one.leo.token })).status, 200);
    const [report2, report1] = (await read('admin-secret')).body.reports;
    assert.deepEqual([report2.recorded, report1.recorded, report2.messages.at(-1).text], [true, false, 'Hello']);
    const listen = (id: number, bearer: string) => mf.dispatchFetch(`https://play.test/api/v1/message-reports/${id}/recording`, { headers: { authorization: `Bearer ${bearer}` } });
    const kept = await listen(report2.id, 'admin-secret');
    assert.deepEqual([kept.status, kept.headers.get('content-type'), kept.headers.get('x-content-type-options')], [200, 'audio/ogg', 'nosniff']);
    assert.ok(Buffer.from(await kept.arrayBuffer()).equals(sound));
    for (const [id, bearer, status] of [[report1.id, 'admin-secret', 404], [report2.id, ada.token, 403], [report2.id, reporter, 403]] as const) {
      const res = await listen(id, bearer);
      await res.text();
      assert.equal(res.status, status);
    }
  } finally {
    await mf.dispose();
  }
});
