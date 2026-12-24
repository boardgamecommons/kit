// What players see of each other at a table: hands, who is looking, and the figures they chose. Hands are passed on at once, counted in the
// room, and never written down (packages/host/test/logs.test.ts looks for them in both hosts' logs and storage).
import { after, before, test } from 'node:test';
import assert from 'node:assert/strict';
import { randomBytes } from 'node:crypto';
import { mkdtempSync, rmSync } from 'node:fs';
import { connect } from 'node:net';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { FIGURE_IDS, type Frame, type ServerMessage } from '@boardgamecommons/core';
import { bundleGame } from '../../cli/src/bundle.ts';
import { startStack } from '../src/stack.ts';

const [ONE, TWO] = FIGURE_IDS;
const root = resolve(import.meta.dirname, '../../..');
const dataDir = mkdtempSync(join(tmpdir(), 'bgc-hands-'));
let stack: Awaited<ReturnType<typeof startStack>>;
let linkToken: string;
let three: string; // a game for three

async function call(method: string, path: string, body?: unknown) {
  const res = await fetch(`${stack.apiUrl}/api/v1${path}`, { method, headers: { 'content-type': 'application/json' }, body: body === undefined ? undefined : JSON.stringify(body) });
  return { status: res.status, body: (await res.json()) as any };
}

before(async () => {
  stack = await startStack({ dataDir });
  const { manifest, files } = await bundleGame(join(root, 'packages/games/hex'));
  const published = await call('POST', '/publish', { manifest: { ...manifest, minSeats: 2, maxSeats: 2 }, files: Object.fromEntries(Object.entries(files).map(([p, b]) => [p, Buffer.from(b).toString('base64')])) });
  assert.equal(published.status, 200, JSON.stringify(published.body));
  linkToken = published.body.linkToken;
  const terraces = await bundleGame(join(root, 'packages/games/terraces'));
  three = (await call('POST', '/publish', { manifest: { ...terraces.manifest, minSeats: 3, maxSeats: 3 }, files: Object.fromEntries(Object.entries(terraces.files).map(([p, b]) => [p, Buffer.from(b).toString('base64')])) })).body.linkToken;
});
after(async () => {
  await stack.stop();
  rmSync(dataDir, { recursive: true, force: true, maxRetries: 5 });
});

/** A page at the table. `next` takes the first message that fits, and leaves the others. */
function page(tableId: string, token?: string) {
  const ws = new WebSocket(`${stack.apiUrl.replace('http', 'ws')}/api/v1/tables/${tableId}/ws${token ? `?token=${token}` : ''}`);
  const inbox: ServerMessage[] = [];
  let wake = () => {};
  ws.addEventListener('message', (e) => (inbox.push(JSON.parse(String(e.data))), wake()));
  const next = async <T extends ServerMessage['t']>(t: T, fits: (m: Extract<ServerMessage, { t: T }>) => boolean = () => true) => {
    const end = Date.now() + 5000;
    for (;;) {
      const i = inbox.findIndex((m) => m.t === t && fits(m as Extract<ServerMessage, { t: T }>));
      if (i >= 0) return inbox.splice(i, 1)[0] as Extract<ServerMessage, { t: T }>;
      if (Date.now() > end) throw new Error(`no ${t} came; waiting: ${JSON.stringify(inbox.map((m) => m.t))}`);
      await new Promise<void>((done) => ((wake = done), setTimeout(done, 100)));
    }
  };
  const say = (msg: unknown) => ws.send(typeof msg === 'string' ? msg : JSON.stringify(msg));
  /** Everything the room said before it answered this. */
  const settled = async () => {
    say({ t: 'sync' });
    await next('chat-history');
  };
  return { ws, inbox, next, say, settled };
}

/** A page that takes no notice when the room closes its connection, and goes on sending. A WebSocket can't do that, so this writes the frames
 * itself. */
async function deaf(tableId: string, token: string) {
  const { hostname, port } = new URL(stack.apiUrl);
  const socket = connect(Number(port), hostname);
  socket.on('error', () => {});
  let got = Buffer.alloc(0);
  let wake = () => {};
  socket.on('data', (d) => ((got = Buffer.concat([got, d as Buffer])), wake()));
  const until = async (seen: () => boolean, what: string) => {
    for (const end = Date.now() + 5000; !seen(); ) {
      if (Date.now() > end) throw new Error(`the raw connection never had ${what}`);
      await new Promise<void>((done) => ((wake = done), setTimeout(done, 50)));
    }
  };
  socket.write(`GET /api/v1/tables/${tableId}/ws?token=${token} HTTP/1.1\r\nHost: ${hostname}:${port}\r\nConnection: Upgrade\r\nUpgrade: websocket\r\nSec-WebSocket-Version: 13\r\nSec-WebSocket-Key: ${randomBytes(16).toString('base64')}\r\n\r\n`);
  await until(() => got.includes('"t":"frame"'), 'a frame');
  const say = (msg: unknown) => {
    const body = Buffer.from(JSON.stringify(msg));
    const length = body.length < 126 ? [0x80 | body.length] : [0x80 | 126, body.length >> 8, body.length & 255];
    socket.write(Buffer.concat([Buffer.from([0x81, ...length, 0, 0, 0, 0]), body])); // a mask of zeros leaves the body as it is
  };
  return { say, closed: () => until(() => got.includes('seat-rotated'), 'a close'), end: () => socket.destroy() };
}

async function sit(tableId: string, nickname: string) {
  const joined = await call('POST', `/tables/${tableId}/join`, { nickname });
  assert.equal(joined.status, 200, JSON.stringify(joined.body));
  return joined.body as { seat: string; token: string };
}

async function table(join: object[] = [{}, {}]) {
  const { body } = await call('POST', '/tables', { linkToken, seats: 2 });
  const seats = [];
  for (const [i, more] of join.entries()) {
    const joined = await call('POST', `/tables/${body.tableId}/join`, { nickname: `P${i}`, ...more });
    assert.equal(joined.status, 200, JSON.stringify(joined.body));
    seats.push(joined.body as { seat: string; token: string });
  }
  return { tableId: body.tableId as string, seats };
}

async function seated() {
  const { tableId, seats } = await table();
  const a = page(tableId, seats[0].token);
  await a.next('frame');
  const b = page(tableId, seats[1].token);
  await b.next('frame');
  return { tableId, seats, a, b };
}

test('a hand reaches every other page with the sender’s real seat, and never comes back', async () => {
  const { tableId, a, b } = await seated();
  const watcher = page(tableId);
  await watcher.next('frame');
  a.say({ t: 'touch', at: { x: 0.333, y: 0.1, secret: 1 }, seat: 's1' });
  a.say({ t: 'touch', at: null });
  a.say({ t: 'knock', at: { on: 'stone:1,2' } });
  a.say({ t: 'wave' });
  for (const p of [b, watcher]) {
    assert.deepEqual(await p.next('hand'), { t: 'hand', seat: 's0', hand: { t: 'touch', at: { x: 0.33, y: 0.1 } } });
    assert.deepEqual(await p.next('hand'), { t: 'hand', seat: 's0', hand: { t: 'touch', at: null } });
    assert.deepEqual(await p.next('hand'), { t: 'hand', seat: 's0', hand: { t: 'knock', at: { on: 'stone:1,2' } } });
    assert.deepEqual(await p.next('hand'), { t: 'hand', seat: 's0', hand: { t: 'wave' } });
  }
  await a.settled();
  assert.deepEqual(a.inbox.filter((m) => m.t === 'hand'), []);
});

test('a badly made hand is refused, and a spectator has none', async () => {
  const { tableId, a, b } = await seated();
  a.say({ t: 'touch', at: { on: 'Q of spades' } });
  assert.match((await a.next('error')).error, /touch/);
  const watcher = page(tableId);
  await watcher.next('frame');
  watcher.say({ t: 'wave' });
  assert.match((await watcher.next('error')).error, /Spectators/);
  await b.settled();
  assert.deepEqual(b.inbox.filter((m) => m.t === 'hand'), []);
});

test('a flood from one seat is dropped, and that seat and the other still move', async () => {
  const { a, b } = await seated();
  for (let i = 0; i < 1000; i++) a.say({ t: 'touch', at: { x: 0, y: 0 } });
  for (let i = 0; i < 100; i++) a.say({ t: 'wave' });
  b.say({ t: 'knock', at: { x: 0, y: 0 } });
  await a.next('hand', (m) => m.seat === 's1');
  a.say({ t: 'sync' });
  const { frame } = await a.next('frame');
  const pages = { s0: a, s1: b } as Record<string, typeof a>;
  const first = pages[frame.activeSeats[0]];
  first.say({ t: 'sync' });
  const mine = (await first.next('frame', (m) => m.frame.legalMoves.length > 0)).frame;
  first.say({ t: 'move', move: mine.legalMoves[0], clientMoveId: 'm1' });
  for (const p of [a, b]) await p.next('frame', (m) => m.frame.seq === 1);
  const heard = b.inbox.filter((m) => m.t === 'hand');
  // More than one window can pass while a slow machine reads them.
  assert.ok(heard.length >= 25 && heard.length <= 200, `${heard.length} of 1100 were passed on`);
  assert.deepEqual(a.inbox.filter((m) => m.t === 'error'), [], 'a flood gets no answers, not even a refusal');
});

test('a hidden page is away and a closed one is offline, and one page on show is enough to be here', async () => {
  const { tableId, seats, a, b } = await seated();
  await a.settled();
  assert.deepEqual([...a.inbox, ...b.inbox].filter((m) => m.t === 'presence'), [], 'players arriving for the first time is the usual');
  b.say({ t: 'presence', status: 'away' });
  assert.deepEqual((await a.next('presence')).absent, { s1: 'away' });
  const late = page(tableId);
  assert.deepEqual((await late.next('presence')).absent, { s1: 'away' }, 'whoever arrives is told');

  const phone = page(tableId, seats[1].token);
  assert.deepEqual((await a.next('presence')).absent, {});
  phone.ws.close();
  assert.deepEqual((await a.next('presence')).absent, { s1: 'away' });
  b.ws.close();
  assert.deepEqual((await a.next('presence')).absent, { s1: 'offline' });
  const back = page(tableId, seats[1].token);
  assert.deepEqual((await a.next('presence')).absent, {});
  await back.next('frame');
  await back.settled();
  assert.deepEqual(back.inbox.filter((m) => m.t === 'presence'), [], 'with everyone here there is nothing to say');
  a.say({ t: 'presence', status: 'asleep' });
  assert.match((await a.next('error')).error, /here or away/);
});

test('a figure is chosen when joining or during play, shows to everyone, and survives a restart', async () => {
  const { tableId, seats } = await table([{ figure: ONE }]);
  const a = page(tableId, seats[0].token);
  assert.deepEqual((await a.next('lobby')).lobby.figures, { s0: ONE });
  a.say({ t: 'figure', figure: TWO });
  assert.deepEqual((await a.next('lobby')).lobby.figures, { s0: TWO });
  const joined = await call('POST', `/tables/${tableId}/join`, { nickname: 'P1', figure: 'from-a-later-kit' });
  assert.equal(joined.status, 200, 'an unknown figure keeps nobody out');
  assert.deepEqual((await a.next('frame')).frame.figures, { s0: TWO });
  const b = page(tableId, joined.body.token);
  await b.next('frame');
  b.say({ t: 'figure', figure: 'constructor' });
  assert.match((await b.next('error')).error, /figures/);
  b.say({ t: 'figure', figure: ONE });
  assert.deepEqual((await a.next('frame')).frame.figures, { s0: TWO, s1: ONE });
  const shown = async () => ((await call('GET', `/tables/${tableId}/public-frame`)).body as Frame).figures;
  assert.deepEqual(await shown(), { s0: TWO, s1: ONE });
  await stack.restart();
  assert.deepEqual(await shown(), { s0: TWO, s1: ONE });

  assert.equal((await call('POST', `/tables/${tableId}/forget`, { token: seats[0].token })).status, 200);
  assert.deepEqual(await shown(), { s1: ONE }, 'a removed name takes the figure with it');
  assert.equal((await call('POST', `/tables/${tableId}/leave`, { token: joined.body.token })).status, 200);
  assert.equal(await shown(), undefined, 'the bot that took the seat did not choose one');
});

test('changing figure over and over is slowed down', async () => {
  const { a } = await seated();
  for (const figure of [ONE, TWO, ONE, TWO, ONE, TWO]) a.say({ t: 'figure', figure });
  assert.match((await a.next('error')).error, /Wait a moment/);
});

test('a player whose seat was passed on can’t play, talk or be seen, even on a connection that ignores being closed', async () => {
  const { tableId, seats, a, b } = await seated();
  const old = await deaf(tableId, seats[1].token);
  assert.equal((await call('POST', `/tables/${tableId}/seats/s1/reissue`, { token: seats[0].token })).status, 200);
  await old.closed();
  b.ws.close();
  const said = ['nobody should read this', ONE];
  for (const msg of [{ t: 'touch', at: { x: 0, y: 0 } }, { t: 'wave' }, { t: 'presence', status: 'away' }, { t: 'figure', figure: said[1] }, { t: 'chat', text: said[0], clientMessageId: 'c1' }, { t: 'reaction', reaction: 'clap' }, { t: 'undo' }, { t: 'abandon' }]) old.say(msg);
  for (let i = 0; i < 40; i++) old.say({ t: 'move', move: { q: i % 5, r: Math.floor(i / 5) }, clientMoveId: `old-${i}` });
  await new Promise((done) => setTimeout(done, 500));
  await a.settled();
  const heard = JSON.stringify(a.inbox);
  assert.deepEqual(a.inbox.filter((m) => ['hand', 'chat', 'reaction'].includes(m.t)), []);
  for (const text of said) assert.ok(!heard.includes(text), text);
  a.say({ t: 'sync' });
  const { frame } = await a.next('frame', (m) => m.frame.seq >= 0);
  assert.equal(frame.seq, 0);
  assert.deepEqual(frame.bots, []);
  old.end();
});

test('a page that keeps saying it is hidden and shown is told to nobody more than a few times, and then as it is', async () => {
  const { a, b } = await seated();
  for (let i = 0; i < 100; i++) b.say({ t: 'presence', status: i % 2 ? 'here' : 'away' });
  b.say({ t: 'presence', status: 'away' });
  await b.settled();
  await new Promise((done) => setTimeout(done, 5100));
  await a.settled(); // any message will do
  const told = a.inbox.filter((m) => m.t === 'presence');
  assert.ok(told.length <= 7, `${told.length} were sent`);
  assert.deepEqual(told.at(-1), { t: 'presence', absent: { s1: 'away' } });
});

test('nobody is shown as absent once a bot has their seat', async () => {
  const { tableId, seats, a, b } = await seated();
  b.ws.close();
  assert.deepEqual((await a.next('presence')).absent, { s1: 'offline' });
  assert.equal((await call('POST', `/tables/${tableId}/leave`, { token: seats[1].token })).status, 200);
  assert.deepEqual((await a.next('presence')).absent, {});

  const waiting = await call('POST', '/tables', { linkToken: three, seats: 3 });
  assert.equal(waiting.status, 200, JSON.stringify(waiting.body));
  const id = waiting.body.tableId;
  const [host, guest] = [await sit(id, 'Host'), await sit(id, 'Guest')];
  const h = page(id, host.token);
  await h.next('lobby');
  const g = page(id, guest.token);
  await g.next('lobby');
  g.ws.close();
  assert.deepEqual((await h.next('presence')).absent, { [guest.seat]: 'offline' });
  assert.equal((await call('POST', `/tables/${id}/leave`, { token: guest.token })).status, 200);
  assert.deepEqual((await h.next('presence')).absent, {});
});

test('a hand always comes down, however many touches went before', async () => {
  const { a, b } = await seated();
  for (let i = 0; i < 100; i++) a.say({ t: 'touch', at: { x: 0, y: 0 } });
  a.say({ t: 'touch', at: null });
  await b.next('hand', (m) => m.hand.t === 'touch' && m.hand.at === null);
  for (let i = 0; i < 100; i++) a.say({ t: 'touch', at: null });
  await a.settled();
  await b.settled();
  assert.deepEqual(b.inbox.filter((m) => m.t === 'hand' && m.hand.t === 'touch' && m.hand.at === null), [], 'it only comes down once');
});

test('a hand too long to be one is refused as a hand', async () => {
  const { a } = await seated();
  a.say({ t: 'knock', at: { x: 0, y: 0 }, more: 'x'.repeat(300) });
  assert.match((await a.next('error')).error, /touch/);
});

const at = (hand: string) => (m: Extract<ServerMessage, { t: 'hand' }>) => m.hand.t === hand;
const wait = (ms: number) => new Promise((done) => setTimeout(done, ms));

test('two hands up at once are a high five, and one alone is not', async () => {
  const { a, b } = await seated();
  a.say({ t: 'raise' });
  for (const p of [a, b]) assert.deepEqual(await p.next('hand'), { t: 'hand', seat: 's0', hand: { t: 'raise' } });
  b.say({ t: 'raise' });
  for (const p of [a, b]) assert.deepEqual(await p.next('hand'), { t: 'hand', seat: 's1', hand: { t: 'five', with: 's0' } });
  a.say({ t: 'raise' });
  assert.deepEqual((await b.next('hand')).hand, { t: 'raise' }, 'both hands came down');
  a.say({ t: 'raise' });
  const { what, ms } = await a.next('rest');
  assert.ok(what === 'raise' && ms > 5000 && ms <= 10_000, `${what} ${ms}`);
});

test('everyone feels the same shake, the table then rests, and a restart doesn’t end the rest', async () => {
  const { tableId, seats, a, b } = await seated();
  const watcher = page(tableId);
  await watcher.next('frame');
  a.say({ t: 'sync' });
  const { frame: before } = await a.next('frame');
  a.say({ t: 'shake', power: 0.8 });
  const felt = await a.next('hand', at('shake'));
  assert.ok(felt.seat === 's0' && felt.hand.t === 'shake' && felt.hand.power === 0.8 && Number.isInteger(felt.hand.seed));
  for (const p of [b, watcher]) assert.deepEqual(await p.next('hand', at('shake')), felt);
  b.say({ t: 'shake', power: 1 });
  const table = await b.next('rest');
  assert.ok(table.what === 'shake' && table.ms > 5000 && table.ms <= 8000, `the table rests ${table.ms}`);
  a.say({ t: 'shake', power: 1 });
  assert.ok((await a.next('rest')).ms > 15_000, 'whoever shook it waits longer');
  await a.settled();
  await b.settled();
  assert.deepEqual([...a.inbox, ...b.inbox].filter((m) => m.t === 'hand'), [], 'a refused shake reaches nobody');
  a.say({ t: 'sync' });
  const { frame: after } = await a.next('frame', (m) => m.frame.seq >= 0);
  assert.deepEqual([after.view, after.seq, after.legalMoves], [before.view, before.seq, before.legalMoves]);

  await stack.restart();
  const again = page(tableId, seats[0].token);
  await again.next('frame');
  again.say({ t: 'shake', power: 1 });
  assert.equal((await again.next('rest')).what, 'shake');
  await wait(8000);
  const other = page(tableId, seats[1].token);
  await other.next('frame');
  other.say({ t: 'shake', power: 1 });
  assert.equal((await again.next('hand', at('shake'))).seat, 's1', 'the table has rested');
});

test('only the player due to move is nudged, after a while, and once a turn', async () => {
  const { tableId, seats, a, b } = await seated();
  a.say({ t: 'sync' });
  const due = (await a.next('frame')).frame.activeSeats[0];
  const [mover, waiting] = due === 's0' ? [a, b] : [b, a];
  const other = due === 's0' ? 's1' : 's0';
  waiting.say({ t: 'nudge', to: due });
  const early = await waiting.next('rest');
  assert.ok(early.what === 'nudge' && early.ms > 0 && early.ms <= 8000, `${early.ms}`);
  await wait(early.ms + 50);
  mover.say({ t: 'nudge', to: other });
  assert.deepEqual(await mover.next('rest'), { t: 'rest', what: 'nudge', ms: 0 }, 'it is not their turn');
  mover.say({ t: 'nudge', to: due });
  assert.deepEqual(await mover.next('rest'), { t: 'rest', what: 'nudge', ms: 0 }, 'nobody nudges themselves');
  waiting.say({ t: 'nudge', to: due });
  assert.deepEqual(await mover.next('hand'), { t: 'hand', seat: other, hand: { t: 'nudge', to: due } });
  waiting.say({ t: 'nudge', to: due });
  assert.deepEqual(await waiting.next('rest'), { t: 'rest', what: 'nudge', ms: 0 });
  await stack.restart();
  const back = page(tableId, seats[Number(other[1])].token);
  await back.next('frame');
  back.say({ t: 'nudge', to: due });
  assert.deepEqual(await back.next('rest'), { t: 'rest', what: 'nudge', ms: 0 }, 'the room remembers');
});

test('a flood of shakes, raised hands and nudges gets few answers', async () => {
  const { a, b } = await seated();
  for (let i = 0; i < 100; i++) for (const m of [{ t: 'shake', power: 1 }, { t: 'raise' }, { t: 'nudge', to: 's1' }]) a.say(m);
  await a.settled();
  await b.settled();
  assert.ok(a.inbox.filter((m) => m.t === 'rest' || m.t === 'hand').length <= 10);
  assert.ok(b.inbox.filter((m) => m.t === 'hand').length <= 3);
});

test('nobody meets the hand of a player they hide, or who hides them, and somebody else can', async () => {
  const { body } = await call('POST', '/tables', { linkToken: three, seats: 3 });
  const [a, b, c] = await Promise.all((await Promise.all(['A', 'B', 'C'].map((n) => sit(body.tableId, n)))).sort((x, y) => (x.seat < y.seat ? -1 : 1)).map(async ({ token }) => page(body.tableId, token)));
  for (const p of [a, b, c]) await p.next('frame');
  const heard = async (hand: object, seat: string) => {
    for (const p of [a, b, c]) assert.deepEqual(await p.next('hand'), { t: 'hand', seat, hand });
  };
  a.say({ t: 'raise' });
  await heard({ t: 'raise' }, 's0');
  b.say({ t: 'raise', hides: ['s0'] }); // B has muted A
  await heard({ t: 'raise' }, 's1'); // and nobody hears whom B hides
  c.say({ t: 'raise', hides: ['s1'] });
  await heard({ t: 'five', with: 's0' }, 's2');
  a.say({ t: 'raise' }); // B's hand is still up, and B hides A
  await heard({ t: 'raise' }, 's0');
  c.say({ t: 'raise' });
  await heard({ t: 'five', with: 's1' }, 's2');
});

test('a spectator, a bot’s seat, a table that has not begun and a finished game', async () => {
  const none = { t: 'rest', what: 'nudge', ms: 0 };
  const { body: waiting } = await call('POST', '/tables', { linkToken: three, seats: 3 });
  const early = page(waiting.tableId, (await sit(waiting.tableId, 'A')).token);
  await early.next('lobby');
  early.say({ t: 'nudge', to: 's1' });
  assert.deepEqual(await early.next('rest'), none, 'nobody is due before the game begins');

  const { body: withBot } = await call('POST', '/tables', { linkToken, seats: 2, bots: [1] });
  const alone = page(withBot.tableId, (await sit(withBot.tableId, 'A')).token);
  await alone.next('frame');
  alone.say({ t: 'nudge', to: 's1' });
  assert.deepEqual(await alone.next('rest'), none, 'a bot is not nudged');
  alone.say({ t: 'raise' });
  assert.deepEqual((await alone.next('hand')).hand, { t: 'raise' }, 'or met by a hand');

  const { tableId, b } = await seated();
  const watcher = page(tableId);
  await watcher.next('frame');
  for (const m of [{ t: 'shake', power: 1 }, { t: 'raise' }, { t: 'nudge', to: 's0' }]) {
    watcher.say(m);
    assert.match((await watcher.next('error')).error, /Spectators/);
  }
  await b.settled();
  assert.deepEqual(b.inbox.filter((m) => m.t === 'hand'), []);

  const rules = `globalThis.__bgc = (op, json) => {
    const a = JSON.parse(json);
    const status = (s) => ({ activeSeats: s.over ? [] : ['s0'], outcome: s.over ? { winners: ['s0'] } : null });
    return JSON.stringify(
      op === 'setup' ? { over: false } : op === 'status' ? status(a.state) : op === 'apply' ? { ok: true, legal: true, state: { over: true }, events: [] }
      : op === 'view' ? { ...status(a.state), view: {}, legalMoves: a.state.over || a.seat !== 's0' ? [] : [{ go: 1 }] } : op === 'secrets' ? [] : {});
  };`;
  const short = await call('POST', '/publish', {
    manifest: { id: 'short', name: 'Short', version: '1.0.0', licence: 'MIT', assetLicences: ['CC0-1.0'], ai: { art: 'none', audio: 'none', text: 'none', code: 'none' }, minSeats: 2, maxSeats: 2 },
    files: { 'rules.js': Buffer.from(rules).toString('base64') },
  });
  assert.equal(short.status, 200, JSON.stringify(short.body));
  const { body: over } = await call('POST', '/tables', { linkToken: short.body.linkToken, seats: 2 });
  const [one, two] = [await sit(over.tableId, 'A'), await sit(over.tableId, 'B')].map(({ token }) => page(over.tableId, token));
  await two.next('frame');
  one.say({ t: 'move', move: { go: 1 }, clientMoveId: 'a' });
  await two.next('frame', (m) => !!m.frame.outcome);
  two.say({ t: 'nudge', to: 's0' });
  assert.deepEqual(await two.next('rest'), none, 'nobody is due once it is over');
  two.say({ t: 'raise' });
  assert.deepEqual((await one.next('hand')).hand, { t: 'raise' }, 'a finished game still ends in a high five');
});
