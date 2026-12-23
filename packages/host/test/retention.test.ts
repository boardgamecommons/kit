// The hosted host's sweep (boardgamecommons#95) on its own Workers: the Catalog's alarm, killed between a room and the
// catalogue, finishes the table on its next run.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { join, resolve } from 'node:path';
import { Miniflare, Response as MfResponse } from 'miniflare';
import { bundleGame } from '../../cli/src/bundle.ts';
import { workerModules } from './worker.ts';

const root = resolve(import.meta.dirname, '../../..');
const DAY = 86_400_000;

test('a sweep killed between a room and the catalogue finishes on its next run', async () => {
  const mf = new Miniflare({
    name: 'bgc-host-api',
    ...(await workerModules('test/fixtures/sweep-host.ts')),
    compatibilityDate: '2026-07-01',
    compatibilityFlags: ['nodejs_compat'],
    durableObjects: { CATALOG: { className: 'Catalog', useSQLite: true }, ROOMS: { className: 'MatchRoom', useSQLite: true } },
    r2Buckets: ['BUNDLES'],
    bindings: { SHELL_URL: 'https://play.test', FRAMES_URL: 'https://frames.test', ADMIN_SECRET: 'admin-secret' },
    serviceBindings: { TELEMETRY: { name: 'bgc-host-api', entrypoint: 'TelemetryEntrypoint' }, ASSETS: async () => new MfResponse('shell') },
  });
  try {
    const call = async (method: string, path: string, body?: unknown, bearer?: string) => {
      const res = await mf.dispatchFetch(`https://play.test/api/v1/${path}`, { method, headers: bearer ? { authorization: `Bearer ${bearer}` } : {}, body: body === undefined ? undefined : JSON.stringify(body) });
      return { status: res.status, body: (await res.json()) as any };
    };
    const alarm = async (days: number, dieAfter?: string) => {
      const res = await mf.dispatchFetch(`https://play.test/test/alarm?ahead=${days * DAY}${dieAfter ? `&dieAfter=${dieAfter}` : ''}`);
      return { status: res.status, body: (await res.json()) as any };
    };
    const names = async (id: string) => (await call('GET', `tables/${id}`)).body.seats?.map((s: any) => s.nickname);
    const lastSweep = async () => (await call('GET', 'status', undefined, 'admin-secret')).body.lastSweep;

    // The Catalog sets its first alarm itself.
    for (const end = Date.now() + 10_000; !(await lastSweep())?.finished; await new Promise((r) => setTimeout(r, 100))) assert.ok(Date.now() < end, 'no sweep ran by itself');

    const { body: ada } = await call('POST', 'designers', { name: 'Ada' }, 'admin-secret');
    const bundled = await bundleGame(join(root, 'packages/games/hex'));
    const pub = await call('POST', 'publish', {
      manifest: { ...bundled.manifest, minSeats: 2, maxSeats: 2, licence: 'MIT', assetLicences: ['CC0-1.0'], hostProtocol: 1 },
      files: Object.fromEntries(Object.entries(bundled.files).map(([p, b]) => [p, Buffer.from(b).toString('base64')])),
    }, ada.token);
    assert.equal(pub.status, 200, JSON.stringify(pub.body));

    const sit = async () => {
      const { tableId } = (await call('POST', 'tables', { linkToken: pub.body.linkToken, seats: 2 })).body;
      const seats = [];
      for (const nickname of ['Maya', 'Leo']) {
        const { token } = (await call('POST', `tables/${tableId}/join`, { nickname })).body;
        const ws = (await mf.dispatchFetch(`https://play.test/api/v1/tables/${tableId}/ws?token=${token}`, { headers: { upgrade: 'websocket' } })).webSocket!;
        const inbox: any[] = [];
        ws.addEventListener('message', (e) => inbox.push(JSON.parse(String(e.data))));
        ws.accept();
        const wait = async (pred: (m: any) => boolean) => {
          for (const end = Date.now() + 10_000; Date.now() < end; await new Promise((r) => setTimeout(r, 2))) {
            const got = inbox.findLast(pred);
            if (got) return got;
          }
          throw new Error(`no such message at ${tableId}`);
        };
        seats.push({ ws, wait, token });
      }
      return { tableId, seats };
    };
    const play = async ({ seats }: Awaited<ReturnType<typeof sit>>, most: number) => {
      for (let seq = 0; seq < most; seq++) {
        const frames = await Promise.all(seats.map((s) => s.wait((m) => m.t === 'frame' && m.frame.seq === seq)));
        if (frames[0].frame.outcome) return;
        const at = frames.findIndex((m) => m.frame.activeSeats.includes(m.frame.seat));
        seats[at].ws.send(JSON.stringify({ t: 'move', move: frames[at].frame.legalMoves[0], clientMoveId: `m${seq}` }));
      }
      await seats[0].wait((m) => m.t === 'frame' && m.frame.seq === most);
    };
    const done = await sit();
    await play(done, 200);
    done.seats[0].ws.send(JSON.stringify({ t: 'chat', text: 'good game', clientMessageId: 'gg' }));
    await done.seats[1].wait((m) => m.t === 'chat');
    const stale = await sit();
    await play(stale, 2);
    const replay = (await call('GET', `tables/${done.tableId}/replay`)).body;
    assert.match(replay.finalHash, /./, JSON.stringify(replay));

    const early = await alarm(29);
    assert.equal(early.status, 200, JSON.stringify(early.body));
    assert.ok(early.body.next > 3_500_000 && early.body.next <= 3_600_000, `the next sweep is in an hour, not ${early.body.next} ms`);
    assert.deepEqual(Object.keys((await lastSweep()).removed), ['visitCounts'], 'nothing of the players’ yet');

    // A finished table: the room has dropped its half and the catalogue has not.
    const killed = await alarm(31, 'clear');
    assert.equal(killed.status, 500);
    assert.deepEqual(await names(done.tableId), ['Maya', 'Leo'], 'the catalogue still has its half');
    assert.equal((await lastSweep()).finished, null);
    assert.equal((await alarm(31)).status, 200);
    assert.deepEqual(await names(done.tableId), ['Seat 1', 'Seat 2']);
    assert.notEqual((await lastSweep()).finished, null);
    const { ws } = done.seats[0];
    ws.send(JSON.stringify({ t: 'sync' }));
    assert.deepEqual((await done.seats[0].wait((m) => m.t === 'chat-history' && !m.messages.length)).messages, []);
    assert.deepEqual((await call('GET', `tables/${done.tableId}/replay`)).body, replay, 'the replay is what it was');
    assert.deepEqual(await names(stale.tableId), ['Maya', 'Leo'], 'a game nobody has finished is untouched');

    // An unfinished one.
    assert.equal((await alarm(181, 'erase')).status, 500);
    assert.equal((await call('GET', `tables/${stale.tableId}`)).status, 200, 'the catalogue still lists it');
    assert.equal((await call('GET', `tables/${stale.tableId}/public-frame`)).status, 404, 'its room is empty');
    assert.equal((await alarm(181)).status, 200);
    assert.equal((await call('GET', `tables/${stale.tableId}`)).status, 404);
    assert.equal((await lastSweep()).removed.unfinishedTables, 1);
    assert.deepEqual((await call('GET', `tables/${done.tableId}/replay`)).body, replay);
  } finally {
    await mf.dispose();
  }
});
