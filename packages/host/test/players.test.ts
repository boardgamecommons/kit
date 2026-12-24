// A player with an account on the hosted host: two browsers at one seat, over real sockets, with a platform Worker that alone holds the
// private entrypoint (ADR 0009, boardgamecommons#109).
import { after, test } from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { connect } from 'node:net';
import { join, resolve } from 'node:path';
import { Miniflare, Response as MfResponse } from 'miniflare';
import { bundleGame } from '../../cli/src/bundle.ts';
import { workerModules } from './worker.ts';

const root = resolve(import.meta.dirname, '../../..');
const PLATFORM = `export default { async fetch(req, env) {
  const { call, args } = await req.json();
  try { return Response.json({ answer: await env.PLAYERS[call](...args) }); } catch (e) { return Response.json({ threw: e.message }); }
} }`;
const mf = new Miniflare({
  host: '127.0.0.1',
  port: 0,
  workers: [
    {
      name: 'bgc-host-api',
      ...(await workerModules('test/fixtures/later-host.ts')),
      compatibilityDate: '2026-07-01',
      compatibilityFlags: ['nodejs_compat'],
      durableObjects: { CATALOG: { className: 'Catalog', useSQLite: true }, ROOMS: { className: 'MatchRoom', useSQLite: true } },
      r2Buckets: ['BUNDLES'],
      bindings: { SHELL_URL: 'https://play.test', FRAMES_URL: 'https://frames.test', ADMIN_SECRET: 'admin-secret' },
      serviceBindings: { TELEMETRY: { name: 'bgc-host-api', entrypoint: 'TelemetryEntrypoint' }, ASSETS: async () => new MfResponse('shell') },
    },
    { name: 'platform', modules: true, script: PLATFORM, compatibilityDate: '2026-07-01', serviceBindings: { PLAYERS: { name: 'bgc-host-api', entrypoint: 'PlayersEntrypoint' } } },
  ],
});
after(() => mf.dispose());
const url = await mf.ready;
const platform = (await mf.getWorker('platform')) as unknown as { fetch(url: string, init: object): Promise<Response> };
const players = async (call: string, ...args: unknown[]): Promise<any> => {
  const said = (await (await platform.fetch('http://platform/', { method: 'POST', body: JSON.stringify({ call, args }) })).json()) as { answer?: unknown; threw?: string };
  if (said.threw) throw new Error(said.threw);
  return said.answer;
};
const call = async (method: string, path: string, body?: unknown, headers: Record<string, string> = {}) => {
  const res = await fetch(new URL(`/api/v1/${path}`, url), { method, headers, body: body === undefined ? undefined : JSON.stringify(body) });
  return { status: res.status, body: (await res.json()) as any };
};

const { body: designer } = await call('POST', 'designers', { name: 'Ada' }, { authorization: 'Bearer admin-secret' });
/** The fixture's seats may move at any time, so nothing but `rev` can stop a second move made from the same board. */
const bundled = await bundleGame(join(root, 'checks/fixtures/hostile'));
const { body: game } = await call('POST', 'publish', {
  manifest: { ...bundled.manifest, minSeats: 2, maxSeats: 2, licence: 'MIT', assetLicences: ['CC0-1.0'], hostProtocol: 1 },
  files: Object.fromEntries(Object.entries(bundled.files).map(([p, b]) => [p, Buffer.from(b).toString('base64')])),
}, { authorization: `Bearer ${designer.token}` });

const OK = { kind: 'ok' };
/** One browser at a seat, with everything it was ever sent. */
class Page {
  raw: string[] = [];
  closed: { code: number; reason: string } | null = null;
  frame: any;
  private waiting: (() => void)[] = [];
  ws!: { send(data: string): void; close(): void };
  /** Miniflare's own client: Node's says that a connection closed only seconds later. */
  constructor(tableId: string, token: string) {
    const tell = () => this.waiting.splice(0).forEach((go) => go());
    void mf.dispatchFetch(new URL(`/api/v1/tables/${tableId}/ws?token=${token}`, url), { headers: { upgrade: 'websocket' } }).then((res) => {
      const ws = res.webSocket;
      if (!ws) {
        this.closed = { code: res.status, reason: 'refused' };
        return tell();
      }
      ws.addEventListener('message', (e) => {
        this.raw.push(String(e.data));
        const m = JSON.parse(String(e.data));
        if (m.t === 'frame') this.frame = m.frame;
        tell();
      });
      ws.addEventListener('close', (e) => { this.closed = { code: e.code, reason: e.reason }; tell(); });
      ws.accept();
      this.ws = ws;
    });
  }
  get messages(): any[] { return this.raw.map((r) => JSON.parse(r)); }
  async until(what: string, ready: () => unknown, ms = 10_000) {
    const end = Date.now() + ms;
    while (!ready()) {
      if (Date.now() > end) throw new Error(`waited too long for ${what}; got ${this.raw.slice(-3).join('\n')}`);
      await Promise.race([new Promise<void>((go) => this.waiting.push(go)), new Promise((go) => setTimeout(go, 200))]);
    }
  }
  send(msg: object) { this.ws.send(JSON.stringify(msg)); }
  move(id: string, rev?: number) { this.send({ t: 'move', move: OK, clientMoveId: id, ...(rev === undefined ? {} : { rev }) }); }
}

/** Why the host closes this connection. Read from the wire: a client says it only once both sides have shut the connection, seconds later. */
async function watchClose(tableId: string, token: string) {
  const { hostname, port } = url;
  const socket = connect(Number(port), hostname);
  after(() => socket.destroy());
  let got = '';
  socket.on('data', (d) => (got += d.toString('latin1')));
  socket.write(`GET /api/v1/tables/${tableId}/ws?token=${token} HTTP/1.1\r\nHost: ${hostname}\r\nUpgrade: websocket\r\nConnection: Upgrade\r\nSec-WebSocket-Version: 13\r\nSec-WebSocket-Key: dGhlIHNhbXBsZSBub25jZQ==\r\n\r\n`);
  const until = async (words: string[]) => {
    for (const end = Date.now() + 5000; Date.now() < end; await new Promise((r) => setTimeout(r, 5))) {
      const found = words.find((w) => got.includes(w));
      if (found) return found;
    }
    return null;
  };
  assert.ok(await until(['"seq"']), 'no board came');
  return { reason: () => until(['signed-out', 'reconnect', 'abandoned', 'seat-rotated']), quiet: () => !/signed-out|reconnect|abandoned|seat-rotated/.test(got) };
}

/** Sam, signed in on a laptop and a phone, and Kit, a guest. */
async function table() {
  const { body: { tableId } } = await call('POST', 'tables', { linkToken: game.linkToken, seats: 2 });
  const { body: laptopSeat } = await call('POST', `tables/${tableId}/join`, { nickname: 'Sam' });
  const { body: kitSeat } = await call('POST', `tables/${tableId}/join`, { nickname: 'Kit' });
  const [sam, laptop, phone] = [randomUUID(), randomUUID(), randomUUID()];
  assert.equal((await players('claimSeats', sam, laptop, [{ tableId, token: laptopSeat.token }]))[0].result, 'linked');
  const opened = await players('openSeat', sam, phone, tableId);
  const pages = { laptop: new Page(tableId, laptopSeat.token), phone: new Page(tableId, opened.token), kit: new Page(tableId, kitSeat.token) };
  for (const [name, p] of Object.entries(pages)) await p.until(`${name}'s first board`, () => p.frame);
  return { tableId, sam, devices: { laptop, phone }, tokens: { laptop: laptopSeat.token, phone: opened.token, kit: kitSeat.token }, ...pages };
}

test('a move in one browser shows in the other within a second, and closing one never frees the seat', async () => {
  const { tableId, laptop, phone, kit, tokens } = await table();
  const at = performance.now();
  laptop.move('l1', laptop.frame.rev);
  await phone.until('the move', () => phone.frame.seq === 1);
  const ms = performance.now() - at;
  assert.ok(ms < 1000, `it took ${ms} ms`);
  laptop.ws.close();
  phone.move('p1', phone.frame.rev);
  await kit.until('the phone\'s move', () => kit.frame.seq === 2);
  assert.ok(!kit.messages.some((m) => m.t === 'presence' && m.absent.s0), 'one page is enough to be here');
  const { body: info } = await call('GET', `tables/${tableId}`, undefined, { authorization: `Bearer ${tokens.laptop}` });
  assert.deepEqual([info.seat, info.linked, info.seats[0]], ['s0', true, { seat: 's0', bot: false, nickname: 'Sam' }]);
});

test('when both move at once the first counts, and the other gets the new board without an error', async () => {
  const { laptop, phone, kit } = await table();
  const { rev } = laptop.frame;
  assert.equal(typeof rev, 'number');
  assert.equal(phone.frame.rev, rev);
  laptop.move('l1', rev);
  phone.move('p1', rev);
  // Two sockets promise no order, so either move may be the first.
  const wasLate = (p: Page) => p.messages.some((m) => m.dropped);
  await kit.until('a dropped move', () => wasLate(laptop) || wasLate(phone));
  const [first, late, lateId] = wasLate(phone) ? [laptop, phone, 'p1'] : [phone, laptop, 'l1'];
  const [dropped] = late.messages.filter((m) => m.dropped);
  assert.equal(dropped.dropped, lateId);
  assert.deepEqual([dropped.frame.seq, dropped.frame.log.length], [1, 1]);
  assert.ok(!late.messages.some((m) => m.t === 'error'));
  await first.until('its own move', () => first.frame.seq === 1);
  // An undo lowers seq and never rev, so a move from before it is still seen as late.
  first.send({ t: 'undo', rev: first.frame.rev });
  await first.until('the undo', () => first.frame.seq === 0);
  late.move('late2', dropped.frame.rev);
  await late.until('its second dropped move', () => late.messages.some((m) => m.dropped === 'late2'));
  // Other seats' moves do not matter, a repeat of a move that counted is no late one, and an old tab names no board.
  const before = first.frame.rev;
  kit.move('k1', kit.frame.rev);
  await first.until('Kit\'s move', () => first.frame.seq === 1);
  first.move('f2', before);
  await first.until('its move after Kit\'s', () => first.frame.seq === 2);
  first.move('f2', before);
  late.move('late3');
  await late.until('the old tab\'s move', () => late.frame.seq === 3);
  assert.ok(!first.messages.some((m) => m.dropped || m.t === 'error'));
});

test('ending one browser closes it alone, and a deleted player leaves a bot and no name', async () => {
  const { tableId, sam, devices, tokens, laptop, phone, kit } = await table();
  kit.send({ t: 'chat', text: 'hello', clientMessageId: 'c1' });
  phone.send({ t: 'chat', text: 'my words', clientMessageId: 'c2' });
  await kit.until('the chat', () => kit.raw.some((r) => r.includes('my words')));
  const ends = { laptop: await watchClose(tableId, tokens.laptop), phone: await watchClose(tableId, tokens.phone) };
  assert.deepEqual(await players('endDevice', devices.laptop), { finished: true });
  assert.equal(await ends.laptop.reason(), 'signed-out');
  assert.ok(ends.phone.quiet());
  const again = new Page(tableId, tokens.laptop);
  await again.until('a refusal', () => again.closed);
  assert.equal(again.closed!.code, 403);

  assert.deepEqual(await players('forgetPlayer', sam), { finished: true });
  assert.equal(await ends.phone.reason(), 'abandoned');
  await kit.until('the bot', () => kit.frame.bots.includes('s0'));
  kit.move('k1', kit.frame.rev);
  await kit.until('its own move', () => kit.frame.log.some((e: any) => e.seat === 's1'));
  const { body: info } = await call('GET', `tables/${tableId}`);
  assert.deepEqual(info.seats, [{ seat: 's0', bot: true, nickname: 'Seat 1' }, { seat: 's1', bot: false, nickname: 'Kit' }]);
  const late = new Page(tableId, tokens.kit);
  await late.until('the chat', () => late.messages.some((m) => m.t === 'chat-history'));
  assert.ok(!late.raw.some((r) => r.includes('Sam') || r.includes('my words')), late.raw.join('\n'));
  // Nothing anyone was sent says whose account it was.
  const everything = [laptop, phone, kit, late].flatMap((p) => p.raw).join('\n') + JSON.stringify(info);
  for (const secret of [sam, devices.laptop, devices.phone, tokens.phone]) assert.ok(!everything.includes(secret));
});

test('the public API cannot name a player, and a table\'s host cannot take a signed-in player\'s seat', async () => {
  const { tableId, sam, devices, tokens } = await table();
  const as = { playerId: sam, player_id: sam, deviceId: devices.phone, device_id: devices.phone };
  const headers = { 'x-bgc-player': sam, 'x-bgc-device': devices.phone, 'x-bgc-tester': `player:${sam}` };
  for (const op of ['leave', 'forget', 'reclaim-token', 'block', 'rematch', 'expel', 'push-subscription']) {
    const r = await call('POST', `tables/${tableId}/${op}`, { ...as, testerId: `player:${sam}`, seat: 's1' }, headers);
    assert.ok(r.status >= 400, `${op} answered ${r.status}`);
  }
  for (const path of ['internal/players', 'players', 'players/openSeat']) assert.equal((await call('POST', path, { call: 'openSeat', args: [sam, devices.phone, tableId] }, headers)).status, 404);
  assert.equal((await call('GET', 'blocks', undefined, headers)).status, 400);
  // Sam has the first seat, so Sam is the host here: neither their own link nor one for a signed-in player is made.
  assert.equal((await call('POST', `tables/${tableId}/reclaim-token`, { token: tokens.laptop })).body.code, 'SEAT_LINKED');
  const kit = randomUUID();
  assert.equal((await players('claimSeats', kit, randomUUID(), [{ tableId, token: tokens.kit }]))[0].result, 'linked');
  assert.equal((await call('POST', `tables/${tableId}/seats/s1/reissue`, { token: tokens.laptop })).body.code, 'SEAT_LINKED');
  const released = await players('releaseSeat', kit, null, tableId);
  assert.equal(released.token, null);
  assert.equal((await call('POST', `tables/${tableId}/seats/s1/reissue`, { token: tokens.laptop })).status, 200, 'a guest seat can be passed on again');
});

test('a connection from before the seat was linked is asked to come back, not shut out', async () => {
  const { body: { tableId } } = await call('POST', 'tables', { linkToken: game.linkToken, seats: 2, bots: [1] });
  const { body: seat } = await call('POST', `tables/${tableId}/join`, { nickname: 'Sam' });
  const early = await watchClose(tableId, seat.token);
  const [sam, laptop, phone] = [randomUUID(), randomUUID(), randomUUID()];
  await players('claimSeats', sam, laptop, [{ tableId, token: seat.token }]);
  assert.equal(await early.reason(), 'reconnect', 'whoever else had the seat’s token stops seeing the hand');
  const back = new Page(tableId, seat.token);
  await back.until('a board', () => back.frame);
  await players('openSeat', sam, phone, tableId);
  await players('endDevice', phone);
  await new Promise((go) => setTimeout(go, 200));
  assert.equal(back.closed, null, 'the laptop plays on');
});

test('a seat due for seven days with no move may be handed to a bot', async () => {
  const { tableId, tokens, laptop, kit } = await table();
  kit.move('k1');
  await laptop.until('the move', () => laptop.frame.seq === 1);
  const expel = () => call('POST', `tables/${tableId}/expel`, { token: tokens.kit, seat: 's0' });
  const sync = () => (kit.send({ t: 'sync' }), kit.raw.push('{}'));
  await fetch(new URL('/?later=6', url));
  assert.equal((await expel()).status, 409);
  await fetch(new URL('/?later=2', url));
  sync();
  await kit.until('the stalled seat', () => kit.frame.timedOutSeats?.includes('s0'));
  assert.equal((await expel()).status, 200);
  await kit.until('the bot', () => kit.frame.bots.includes('s0'));
});

test('a turn on a clock is the clock\'s to end, however long it runs', async () => {
  const { body: { tableId } } = await call('POST', 'tables', { linkToken: game.linkToken, seats: 2, turnSeconds: 30 * 86_400 });
  const { body: sam } = await call('POST', `tables/${tableId}/join`, { nickname: 'Sam' });
  const { body: kit } = await call('POST', `tables/${tableId}/join`, { nickname: 'Kit' });
  const page = new Page(tableId, kit.token);
  await page.until('a board', () => page.frame);
  page.move('k1');
  await page.until('the move', () => page.frame.seq === 1);
  await fetch(new URL('/?later=8', url));
  assert.equal((await call('POST', `tables/${tableId}/expel`, { token: kit.token, seat: 's0' })).status, 409);
  const again = new Page(tableId, sam.token);
  await again.until('a board', () => again.frame);
  assert.equal(again.frame.timedOutSeats, undefined);
});
