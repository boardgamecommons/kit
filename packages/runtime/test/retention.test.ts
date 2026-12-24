// Deleting player data when it is due (boardgamecommons#95), on a fake clock. packages/host/test/retention.test.ts kills
// the hosted host's own sweep halfway.
import { mock, test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, readdirSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join as pathJoin } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { api, createTable, join, push, root, Seat, withStack, type Stack } from '../../../checks/lib.ts';
import { nodeDb } from '../src/catalog-node.ts';
import { catalogOn } from '../src/catalog.ts';
import { handleApi, type ApiCtx } from '../src/api.ts';
import { gameAnalytics } from '../src/analytics.ts';
import { roomsDir } from '../src/miniflare.ts';
import { keepDays, keepDaysProblem, lastSweep, setKeepDays, sweepBatch } from '../src/retention.ts';

const DAY = 86_400_000;
const T0 = Date.UTC(2027, 0, 1);

/** A catalogue on a clock that stands still at T0, with rooms that only note what they were asked. */
function fixture() {
  mock.timers.enable({ apis: ['Date'], now: T0 });
  const db = nodeDb(':memory:');
  const catalog = catalogOn(db);
  catalog.addVersion({ version_id: 'v', game_id: 'g', semver: '1.0.0', name: 'G', digest: 'd', ui: null, min_seats: 2, max_seats: 2, ai: null }, 'link');
  const asked: string[] = [];
  let answer: (tableId: string, op: string) => { status: number; body: any } | void = () => {};
  const room = async (tableId: string, op: string) => {
    asked.push(`${op} ${tableId}`);
    return answer(tableId, op) ?? { status: 200, body: { stands: 'x', messages: 2, hiddenFrom: null } };
  };
  const table = (id: string) => {
    catalog.addTable({ table_id: id, version_id: 'v', link_token: 'link', seats: 2, bots: '[]', turn_seconds: null });
    for (const [i, name] of ['Maya', 'Leo'].entries()) catalog.addSeat({ token: `${id}-${i}`, table_id: id, seat: `s${i}`, nickname: name, link_token: 'link', tester_id: `browser-${name}` });
  };
  return {
    db, catalog, asked, table,
    answers: (f: typeof answer) => (answer = f),
    sweep: async (now: number) => {
      asked.length = 0;
      while (!(await sweepBatch({ catalog, room }, now)));
      return lastSweep(catalog)!;
    },
    [Symbol.dispose]() {
      db.close();
      mock.timers.reset();
    },
  };
}

test('each kind of row is kept until one second before its period, and gone after it', async () => {
  using f = fixture();
  const { catalog, db } = f;
  f.table('live');
  catalog.recordMoves('live', 1, null, T0);
  const n = (table: string, where = '1') => db.one<{ n: number }>(`SELECT COUNT(*) AS n FROM ${table} WHERE ${where}`)!.n;
  const reclaim = (hash: string, seat: string) => catalog.addReclaimToken({ token_hash: hash, code_hash: `c-${hash}`, table_id: 'live', seat, expires: T0 + 1 });
  reclaim('used', 's0');
  assert.ok(catalog.redeemReclaimToken('live', 'used', 'token', T0, 'new-token'));
  catalog.addFeedback({ table_id: 'live', seat: 's0', rating: 4, comment: 'Loved the harbour' });
  catalog.addIssueReport({ table_id: 'live', seat: 's0', category: 'rules', note: 'It got stuck', seq: 1 });
  catalog.addMessageReport({ table_id: 'live', seat: 's0', reported_seat: 's1', message_id: 'm', messages: '[]', seq: 1 });
  catalog.block('browser-Maya', 'browser-Leo', 'Leo', 'b1');
  catalog.addWaitlist({ contact: 'a@example.com', tier: 'host_pass' }, { maxRows: 9, rateLimit: 9, windowMs: 1 });

  const kinds = [
    { kind: 'recoveryCodes', days: 1, left: () => n('reclaim_tokens') },
    { kind: 'messageReports', days: 90, left: () => n('message_reports') },
    { kind: 'comments', days: 365, left: () => n('feedback', 'comment IS NOT NULL') },
    { kind: 'issueReports', days: 365, left: () => n('issue_reports') },
    { kind: 'waitlist', days: 365, left: () => n('waitlist') },
    { kind: 'blocks', days: 730, left: () => n('blocks') },
  ];
  for (const days of new Set(kinds.map((k) => k.days))) {
    const due = kinds.filter((k) => k.days === days);
    catalog.recordMoves('live', 1, null, T0 + days * DAY); // still being played
    await f.sweep(T0 + days * DAY - 1000);
    for (const { kind, left } of due) assert.equal(left(), 1, `${kind} a second early`);
    const { removed } = await f.sweep(T0 + days * DAY);
    for (const { kind, left } of due) assert.deepEqual([left(), removed[kind]], [0, 1], `${kind} on time, and counted`);
  }
  assert.equal(n('feedback', 'rating = 4'), 1, 'the stars stay');
  assert.equal(catalog.seatFor('live', 'new-token'), 's0', 'the game goes on');
  assert.deepEqual(f.asked, [], 'and its room was never asked anything');
});

test('a finished table loses chat and names on time, each once, and keeps its result', async () => {
  using f = fixture();
  const { catalog } = f;
  f.table('t');
  setKeepDays(catalog, { chat: 10 });
  catalog.recordMoves('t', 9, ['s1'], T0, { s0: 1, s1: 2 });

  await f.sweep(T0 + 10 * DAY - 1000);
  assert.deepEqual(f.asked, []);
  assert.deepEqual((await f.sweep(T0 + 10 * DAY)).removed, { chat: 2 });
  assert.equal(catalog.seatInfoBySeat('t', 's0')!.nickname, 'Maya');
  await f.sweep(T0 + 30 * DAY - 1000);
  assert.deepEqual(f.asked, [], 'the chat is not cleared twice');
  assert.equal(catalog.testers('link'), 2);
  assert.equal((await f.sweep(T0 + 30 * DAY)).removed.names, 2);
  assert.deepEqual(catalog.seatsAt('t').map((s) => s.nickname), ['Seat 1', 'Seat 2']);
  assert.equal(catalog.testerAt('t', 's0'), null);
  assert.equal(catalog.testers('link'), 0, 'a player nobody can name is not one of the link’s testers');
  assert.equal(catalog.seatFor('t', 't-0'), 's0', 'the player can still open the finished game');
  await f.sweep(T0 + 4000 * DAY);
  assert.deepEqual(f.asked, []);
  assert.deepEqual([catalog.table('t')!.winners, catalog.table('t')!.moves], ['["s1"]', 9]);
});

test('alerts go when the game ends, and one added afterwards goes at the next sweep', async () => {
  using f = fixture();
  f.table('t');
  const sub = () => f.catalog.upsertPushSubscription({ table_id: 't', seat: 's0', endpoint: 'https://fcm.googleapis.com/x', p256dh: 'p', auth: 'a' });
  const left = () => f.catalog.pushSubscriptionsForSeat('t', 's0').length;
  sub();
  f.catalog.recordMoves('t', 1, null, T0);
  await f.sweep(T0 + 1);
  assert.equal(left(), 1, 'kept while the game goes on');
  f.catalog.recordMoves('t', 2, ['s0'], T0);
  assert.equal(left(), 0);
  sub();
  assert.equal((await f.sweep(T0 + 1)).removed.subscriptions, 1);
  assert.equal(left(), 0);
});

test('an unfinished table goes after 180 days without a move, and the results still count it', async () => {
  using f = fixture();
  const { catalog } = f;
  f.table('waiting');
  f.table('played');
  f.table('before');
  catalog.recordMoves('played', 3, null, T0 + DAY);
  catalog.recordMoves('before', 3, ['s0'], T0 + 170 * DAY);
  f.db.run("UPDATE tables SET rematch_table_id = 'waiting' WHERE table_id = 'before'");
  catalog.addMessageReport({ table_id: 'waiting', seat: 's0', reported_seat: 's1', message_id: 'm', messages: '[]', seq: 1 }, T0 + 179 * DAY);
  catalog.addIssueReport({ table_id: 'waiting', seat: 's0', category: 'rules', note: 'It got stuck', seq: 1, submitted: T0 + 179 * DAY });
  catalog.addReclaimToken({ token_hash: 'h', code_hash: 'c', table_id: 'waiting', seat: 's0', expires: T0 + 180 * DAY });
  catalog.recordReclaimAttempt('waiting', T0 + 180 * DAY - 1);
  catalog.addFeedback({ table_id: 'waiting', seat: 's0', rating: 5, comment: null });
  catalog.upsertPushSubscription({ table_id: 'waiting', seat: 's0', endpoint: 'https://fcm.googleapis.com/x', p256dh: 'p', auth: 'a' });

  await f.sweep(T0 + 180 * DAY - 1000);
  assert.deepEqual(f.asked, []);
  const { removed } = await f.sweep(T0 + 180 * DAY);
  assert.deepEqual(f.asked, ['settle waiting', 'unrematch before', 'erase waiting'], 'the room is emptied before the catalogue forgets it');
  assert.deepEqual([removed.unfinishedTables, removed.names], [1, 2]);
  assert.equal(catalog.table('waiting'), undefined);
  for (const rows of ['seats', 'issue_reports', 'reclaim_tokens', 'reclaim_attempts', 'feedback', 'push_subscriptions'])
    assert.equal(f.db.one<{ n: number }>(`SELECT COUNT(*) AS n FROM ${rows} WHERE table_id = 'waiting'`)!.n, 0, rows);
  assert.equal(catalog.table('before')!.rematch_table_id, null, 'no link to a table that is gone');
  assert.equal(catalog.messageReports().length, 1, 'a reported message keeps its own period');
  assert.ok(catalog.table('played'), 'its last move was a day later');
  const [v] = gameAnalytics(catalog, 'g', catalog.versionsOf('g'), T0 + 180 * DAY, 7 * DAY);
  assert.deepEqual([v.matches.total, v.matches.abandoned, v.abandonmentRate], [3, 2, 0.6667]);
});

test('a table is kept when its room knows of a newer move, when someone moves meanwhile, and when the room can’t answer', async () => {
  using f = fixture();
  for (const id of ['late', 'moving', 'down', 'gone']) f.table(id);
  const now = T0 + 200 * DAY;
  f.answers((id, op) => {
    if (id === 'late' && op === 'settle') f.catalog.recordMoves('late', 4, null, now); // the report it still owed
    if (id === 'moving' && op === 'erase') return { status: 409, body: { error: 'Someone has just moved.' } };
    if (id === 'down') throw new Error('no answer');
    if (id === 'gone') return { status: 404, body: {} }; // a sweep stopped after the room and before the catalogue
  });
  mock.method(console, 'error', () => {});
  const { failed, finished } = await f.sweep(now);
  assert.ok(!f.asked.includes('erase late'));
  assert.deepEqual(['late', 'moving', 'down', 'gone'].map((id) => !!f.catalog.table(id)), [true, true, true, false]);
  assert.equal(failed, 2);
  assert.equal(finished, now, 'one that fails does not hold up the rest');
  mock.restoreAll();
  f.answers(() => {});
  await f.sweep(now + DAY);
  assert.deepEqual(['moving', 'down'].map((id) => !!f.catalog.table(id)), [false, false], 'tried again next time');
});

test('a game that ended without the catalogue hearing of it is kept as finished', async () => {
  using f = fixture();
  f.table('t');
  f.catalog.recordMoves('t', 8, null, T0 + DAY);
  f.answers((_, op) => (op === 'settle' ? { status: 200, body: { stands: 'x', end: { moves: 9, winners: ['s1'], scores: { s0: 1, s1: 2 } } } } : undefined));
  const { removed } = await f.sweep(T0 + 200 * DAY);
  assert.deepEqual(f.asked, ['settle t', 'clear t'], 'its chat and names were long due');
  const t = f.catalog.table('t')!;
  assert.deepEqual([t.ended, t.moves, t.winners, t.scores], [T0 + DAY, 9, '["s1"]', '{"s0":1,"s1":2}']);
  assert.equal(removed.unfinishedTables, undefined);
});

test('someone who has just sat down keeps a waiting table', async () => {
  using f = fixture();
  f.table('t');
  mock.timers.setTime(T0 + 179 * DAY);
  f.catalog.dropSeat('t', 's1');
  f.catalog.addSeat({ token: 'new', table_id: 't', seat: 's1', nickname: 'Ana', link_token: 'link' });
  await f.sweep(T0 + 200 * DAY);
  assert.deepEqual(f.asked, []);
  assert.equal((await f.sweep(T0 + 359 * DAY)).removed.unfinishedTables, 1);
});

test('nothing that names a player comes back once a table’s names are gone', async () => {
  using f = fixture();
  const { catalog } = f;
  f.table('t');
  catalog.dropSeat('t', 's1');
  catalog.recordMoves('t', 9, ['s1'], T0);
  const now = T0 + 40 * DAY;
  await f.sweep(now);
  mock.timers.setTime(now);
  catalog.addReclaimToken({ token_hash: 'h', code_hash: 'c', table_id: 't', seat: 's0', expires: now + 1000 });
  assert.equal(catalog.redeemReclaimToken('t', 'h', 'token', now, 'again', 'browser-Maya')!.nickname, 'Seat 1');
  assert.equal(catalog.testerAt('t', 's0'), null, 'a recovered seat');
  catalog.addSeat({ token: 'late', table_id: 't', seat: 's1', nickname: 'Ana', link_token: 'link', tester_id: 'browser-Ana' });
  await f.sweep(now + 1);
  assert.deepEqual([catalog.seatInfoBySeat('t', 's1')!.nickname, catalog.testerAt('t', 's1')], ['Seat 2', null], 'a seat first taken after the end');
});

test('chat a player took back goes after 7 days, and more taken back during a sweep is not lost', async () => {
  using f = fixture();
  const { catalog } = f;
  f.table('t');
  catalog.recordMoves('t', 1, null, T0);
  catalog.noteHidden('t', T0);
  await f.sweep(T0 + 7 * DAY - 1000);
  assert.deepEqual(f.asked, []);
  f.answers(() => void catalog.noteHidden('t', T0 + 7 * DAY)); // while the room was at work
  assert.equal((await f.sweep(T0 + 7 * DAY)).removed.chat, 2);
  f.answers(() => {});
  await f.sweep(T0 + 7 * DAY + 1);
  assert.deepEqual(f.asked, ['clear t'], 'asked again');
  await f.sweep(T0 + 30 * DAY);
  assert.deepEqual(f.asked, [], 'and then no more');
});

test('forgetting a player takes their alerts, and a host that stops halfway still knows there is chat to delete', async () => {
  using f = fixture();
  f.table('t');
  for (const seat of ['s0', 's1']) f.catalog.upsertPushSubscription({ table_id: 't', seat, endpoint: 'https://fcm.googleapis.com/x', p256dh: 'p', auth: 'a' });
  let up = false;
  const ctx = { catalog: f.catalog, room: async () => { if (!up) throw new Error('down'); return { status: 200, body: { messages: 1 } }; }, shellUrl: 'https://s.example', sandboxUrl: 'https://f.example' } as unknown as ApiCtx;
  const forget = async () => {
    const res = await handleApi(new Request('https://s.example/api/v1/tables/t/forget', { method: 'POST', body: JSON.stringify({ token: 't-0' }) }), ctx);
    return { status: res.status, body: (await res.json()) as any };
  };
  mock.method(console, 'error', () => {});
  assert.equal((await forget()).status, 503);
  mock.restoreAll();
  assert.ok(f.catalog.dueParts('t', { chat: 0, names: 0, unfinishedTables: 0, removedChat: T0, recordings: 0, recordingsInPlay: 0 })!.hidden);
  up = true;
  assert.deepEqual((await forget()).body, { seat: 's0', name: 'Seat 1', messages: 1, subscriptions: 1 });
  assert.deepEqual(['s0', 's1'].map((seat) => f.catalog.pushSubscriptionsForSeat('t', seat).length), [0, 1]);
});

test('a sweep works in bounded batches', async () => {
  using f = fixture();
  for (let i = 0; i < 25; i++) f.table(`t${i}`);
  for (let i = 0; i < 1200; i++) f.db.run('INSERT INTO blocks (block_id, blocker, blocked, nickname, created) VALUES (?, ?, ?, ?, ?)', `b${i}`, `x${i}`, 'y', 'Y', T0);
  const now = T0 + 800 * DAY;
  const room = async () => ({ status: 200, body: {} });
  const left = () => [f.catalog.tableCount(), f.db.one<{ n: number }>('SELECT COUNT(*) AS n FROM blocks')!.n];
  assert.equal(await sweepBatch({ catalog: f.catalog, room }, now), false);
  assert.deepEqual(left(), [15, 700]);
  assert.equal(lastSweep(f.catalog)!.finished, null);
  await f.sweep(now);
  assert.deepEqual(left(), [0, 0]);
  assert.deepEqual([lastSweep(f.catalog)!.removed.unfinishedTables, lastSweep(f.catalog)!.removed.blocks], [25, 1200], 'counted across batches');
});

test('the host admin sets the periods and reads what the last sweep removed', async () => {
  using f = fixture();
  const ctx = { catalog: f.catalog, room: async () => ({ status: 200, body: {} }), hosted: { adminSecret: 'secret' }, budget: { maxRooms: 9, maxBundleBytes: 9 }, shellUrl: 'https://s.example', sandboxUrl: 'https://f.example', analyticsStaleMs: 1 } as unknown as ApiCtx;
  const call = async (method: string, path: string, body?: object, bearer = 'secret') => {
    const res = await handleApi(new Request(`https://s.example/api/v1/${path}`, { method, headers: { authorization: `Bearer ${bearer}` }, body: body && JSON.stringify(body) }), ctx);
    return { status: res.status, body: (await res.json()) as any };
  };
  assert.equal((await call('GET', 'status')).body.lastSweep, null);
  for (const bad of [[], { chats: 3 }, { chat: 0 }, { chat: 1.5 }, { chat: null }, { unfinishedTables: 30 }, { waitlist: 99_999 }])
    assert.equal((await call('POST', 'limits', { keepDays: bad, monthlyTables: 3 })).status, 400, JSON.stringify(bad));
  assert.equal((await call('GET', 'status')).body.monthlyTables.limit, 500, 'a refused change changes nothing');
  assert.equal((await call('POST', 'limits', { keepDays: { chat: 7 } }, 'other')).status, 403);
  assert.equal((await call('POST', 'limits', { keepDays: { chat: 7 } })).body.keepDays.chat, 7);
  await call('POST', 'limits', { keepDays: { names: 8 } });
  assert.deepEqual([keepDays(f.catalog).chat, keepDays(f.catalog).names, keepDays(f.catalog).unfinishedTables], [7, 8, 180]);
  assert.equal(keepDaysProblem({ unfinishedTables: 31 }), null);
  f.table('t');
  await f.sweep(T0 + 180 * DAY);
  assert.deepEqual((await call('GET', 'status')).body.lastSweep, { started: T0 + 180 * DAY, finished: T0 + 180 * DAY, removed: { unfinishedTables: 1, names: 2 }, failed: 0 });
});

// The rest runs on a real Reference host.

type Swept = Stack & { sweep(now?: number): Promise<void> };
const post = (stack: Stack, path: string, body: object) => api(stack, 'POST', `/api/v1${path}`, body);
const history = (m: { t: string }) => m.t === 'chat-history';

async function sitTwo(stack: Stack, linkToken: string) {
  const { tableId } = await createTable(stack, linkToken, 2);
  const [a, b] = [await join(stack, tableId, 'Zephyrine'), await join(stack, tableId, 'Ptolemy')];
  const [s0, s1] = [new Seat(stack, tableId, a.token), new Seat(stack, tableId, b.token)];
  await Promise.all([s0.connect(), s1.connect()]);
  for (const [s, text] of [[s0, 'marmalade'], [s1, 'periwinkle']] as const) {
    const heard = Promise.all([s0, s1].map((x) => x.next((m) => m.t === 'chat')));
    s.send({ t: 'chat', text, clientMessageId: text });
    await heard;
  }
  return { tableId, s0, s1, close: () => (s0.close(), s1.close()) };
}
type Pair = Awaited<ReturnType<typeof sitTwo>>;

async function play({ s0, s1 }: Pair, most = 200) {
  for (let i = 0; i < most && !s0.latestFrame()!.outcome; i++) {
    const { seq, activeSeats } = s0.latestFrame()!;
    const mover = activeSeats.includes('s0') ? s0 : s1;
    mover.send({ t: 'move', move: (await mover.frameAtLeast(seq)).legalMoves[0], clientMoveId: `m-${seq}` });
    await Promise.all([s0.frameAtLeast(seq + 1), s1.frameAtLeast(seq + 1)]);
  }
}

const roomFiles = (dataDir: string) => readdirSync(roomsDir(dataDir)).filter((f) => /^[0-9a-f]{64}\.sqlite$/.test(f)).map((f) => pathJoin(roomsDir(dataDir), f));

/** Every value a stopped host has on disk, in its catalogue and its rooms. */
function onDisk(dataDir: string): string {
  const files = [pathJoin(dataDir, 'catalog.sqlite'), ...roomFiles(dataDir)];
  return files.map((file) => {
    const db = new DatabaseSync(file, { readOnly: true });
    try {
      const names = db.prepare("SELECT name FROM sqlite_master WHERE type = 'table' AND name NOT LIKE 'sqlite_%'").all() as { name: string }[];
      return JSON.stringify(names.map(({ name }) => db.prepare(`SELECT * FROM "${name}"`).all()));
    } finally {
      db.close();
    }
  }).join('\n');
}

test('a finished game replays to the same final state once its names and chat are gone, and a game in play goes on', async () => {
  const { startStack } = await import('../src/stack.ts');
  const dataDir = mkdtempSync(pathJoin(tmpdir(), 'bgc-retention-'));
  const stack: Swept = await startStack({ dataDir });
  try {
    const { linkToken } = await push(stack, `${root}/packages/games/hex`);
    const done = await sitTwo(stack, linkToken);
    await play(done);
    const live = await sitTwo(stack, linkToken);
    await play(live, 3);
    const stale = await sitTwo(stack, linkToken);
    await play(stale, 2);
    const next = (await post(stack, `/tables/${done.tableId}/rematch`, { token: done.s0.token })).body.tableId as string;
    const read = async (id: string, what: string) => (await api(stack, 'GET', `/api/v1/tables/${id}${what}`)).body;
    const replay = await read(done.tableId, '/replay');
    const frame = await read(done.tableId, '/replay/frame?move=5');
    assert.equal(frame.frame.seatNames.s0, 'Zephyrine');

    // A month on: the finished game's chat and names go, and whoever is looking sees it.
    const cleared = done.s1.next(history);
    await stack.sweep(Date.now() + 31 * DAY);
    assert.deepEqual((await cleared as any).messages, []);
    assert.deepEqual(await read(done.tableId, '/replay'), replay, 'same moves, seed and final hash');
    const after = await read(done.tableId, '/replay/frame?move=5');
    assert.deepEqual(after.frame.seatNames, { s0: 'Seat 1', s1: 'Seat 2' });
    assert.deepEqual(after.frame.view, frame.frame.view);
    assert.deepEqual((await read(done.tableId, '')).seats.map((s: any) => s.nickname), ['Seat 1', 'Seat 2']);
    const late = done.s1.next((m) => m.t === 'error');
    done.s1.send({ t: 'chat', text: 'anyone?', clientMessageId: 'late' });
    assert.match((await late as any).error, /has closed/);
    await play(live, 1); // the game in play has everything
    assert.deepEqual(live.s0.latestFrame()!.seatNames, { s0: 'Zephyrine', s1: 'Ptolemy' });

    // Half a year on, the tables nobody moved at go. This one has a move that is newer than the others'.
    live.close();
    const { openCatalog } = await import('../src/catalog-node.ts');
    await stack.stop();
    const catalog = openCatalog(pathJoin(dataDir, 'catalog.sqlite'));
    catalog.recordMoves(live.tableId, 4, null, Date.now() + 100 * DAY);
    catalog.close();
    for (const file of roomFiles(dataDir)) { // as rooms were before chat could be taken back
      const db = new DatabaseSync(file);
      if (db.prepare('PRAGMA table_info(chat)').all().some((c) => c.name === 'hidden')) db.exec('ALTER TABLE chat DROP COLUMN hidden');
      db.close();
    }
    await stack.restart();
    const open = new Seat(stack, stale.tableId, stale.s0.token);
    await open.connect();
    const told = open.next((m) => m.t === 'revoked');
    await stack.sweep(Date.now() + 181 * DAY);
    assert.match((await told as any).reason, /deleted/);
    for (const id of [stale.tableId, next]) assert.equal((await api(stack, 'GET', `/api/v1/tables/${id}`)).status, 404);
    const again = (await post(stack, `/tables/${done.tableId}/rematch`, { token: done.s0.token })).body.tableId;
    assert.ok(again && again !== next, 'the finished game can still start a new rematch');

    // The game in play survives it all, over a restart.
    await stack.restart();
    const [s0, s1] = [new Seat(stack, live.tableId, live.s0.token), new Seat(stack, live.tableId, live.s1.token)];
    const talk = s0.next(history);
    assert.equal((await s0.connect()).seq, 4);
    await s1.connect();
    assert.deepEqual((await talk as any).messages.map((m: any) => m.text), ['marmalade', 'periwinkle']);
    await play({ ...live, s0, s1 });
    assert.ok(s0.latestFrame()!.outcome, 'and is played to its end');
    s0.close();
    s1.close();
    await stack.sweep(Date.now() + 40 * DAY);
    await stack.stop();
    assert.doesNotMatch(onDisk(dataDir), /Zephyrine|Ptolemy|marmalade|periwinkle/, 'nothing of theirs is left in any file');
  } finally {
    await stack.stop();
    rmSync(dataDir, { recursive: true, force: true, maxRetries: 5 });
  }
});

test('a player can have their own name, chat and alerts removed from a table at once', async () => {
  await withStack(async (stack) => {
    const { linkToken } = await push(stack, `${root}/packages/games/hex`);
    const pair = await sitTwo(stack, linkToken);
    const { tableId, s0, s1 } = pair;
    await play(pair, 1);
    const forget = (id: string, token: string) => post(stack, `/tables/${id}/forget`, { token });
    assert.equal((await forget(tableId, 'nope')).status, 403);
    assert.equal((await forget('0'.repeat(32), s0.token)).status, 404);

    const seen = s1.next(history);
    const renamed = s1.next((m) => m.t === 'frame');
    const r = await forget(tableId, s0.token);
    assert.deepEqual([r.status, r.body], [200, { seat: 's0', name: 'Seat 1', messages: 1, subscriptions: 0 }]);
    assert.deepEqual((await seen as any).messages.map((m: any) => m.text), ['periwinkle'], 'the other player keeps theirs');
    assert.deepEqual((await renamed as any).frame.seatNames, { s0: 'Seat 1', s1: 'Ptolemy' });
    assert.deepEqual((await api(stack, 'GET', `/api/v1/tables/${tableId}`)).body.seats.map((s: any) => s.nickname), ['Seat 1', 'Ptolemy']);
    assert.equal((await forget(tableId, s0.token)).body.messages, 0, 'asking twice is harmless');

    // Nobody sees it any more, but it can still be reported, and comes with a report of what followed it.
    assert.equal((await post(stack, `/tables/${tableId}/message-reports`, { token: s1.token, messageId: 'marmalade' })).status, 201);
    assert.equal((await post(stack, `/tables/${tableId}/message-reports`, { token: s0.token, messageId: 'periwinkle' })).body.sent, 2);
    const synced = s1.next(history);
    s1.send({ t: 'sync' });
    assert.deepEqual((await synced as any).messages.map((m: any) => m.text), ['periwinkle']);
    const refused = s0.next((m) => m.t === 'error');
    s0.send({ t: 'chat', text: 'marmalade', clientMessageId: 'marmalade' });
    assert.match((await refused as any).error, /was removed/);

    // The host passes Ptolemy's seat to themself. That doesn't make what Ptolemy said theirs to take back.
    const link = (await post(stack, `/tables/${tableId}/seats/s1/reissue`, { token: s0.token })).body.reclaimToken;
    const taken = (await post(stack, `/tables/${tableId}/reclaim`, { token: link })).body.token;
    assert.equal((await forget(tableId, taken)).body.messages, 0);
    const again = new Seat(stack, tableId, taken);
    const kept = again.next(history);
    await again.connect();
    assert.deepEqual((await kept as any).messages.map((m: any) => m.text), ['periwinkle']);
    const said = again.next((m) => m.t === 'chat');
    again.send({ t: 'chat', text: 'mine', clientMessageId: 'mine' });
    await said;
    assert.equal((await forget(tableId, taken)).body.messages, 1, 'but what they say from now on is');
    // Moving one's own seat to another device changes nothing.
    const own = (await post(stack, `/tables/${tableId}/reclaim-token`, { token: s0.token })).body.reclaimToken;
    const back = s0.next((m) => m.t === 'chat');
    s0.send({ t: 'chat', text: 'tangerine', clientMessageId: 'tangerine' });
    await back;
    const moved = (await post(stack, `/tables/${tableId}/reclaim`, { token: own })).body.token;
    assert.equal((await forget(tableId, moved)).body.messages, 1);

    pair.close();
    [pair.s0, pair.s1] = [new Seat(stack, tableId, moved), again];
    await pair.s0.connect();
    await play(pair); // and the game goes on, with the same seat
    assert.ok(pair.s0.latestFrame()!.outcome);
    pair.close();

    // While a table still waits, the seat stays taken.
    const waiting = await createTable(stack, linkToken, 2);
    const { token } = await join(stack, waiting.tableId, 'Zephyrine');
    assert.equal((await forget(waiting.tableId, token)).status, 200);
    assert.equal((await join(stack, waiting.tableId, 'Ptolemy')).seat, 's1');
  });
});

test('the Reference host sweeps by itself, a minute after it starts and every hour after that', async () => {
  const { startStack } = await import('../src/stack.ts');
  const dataDir = mkdtempSync(pathJoin(tmpdir(), 'bgc-retention-'));
  const real = globalThis.setTimeout;
  const waits: number[] = [];
  let swept = () => {};
  const hourly = new Promise<void>((done) => (swept = done));
  globalThis.setTimeout = Object.assign((fn: (...args: any[]) => void, ms?: number, ...args: any[]) => {
    if (ms === 60_000 && !waits.length) return waits.push(ms), real(fn, 0, ...args);
    if (ms === 3_600_000) waits.push(ms), swept();
    return real(fn, ms, ...args);
  }, real) as typeof setTimeout;
  try {
    const stack = await startStack({ dataDir });
    await hourly;
    await stack.stop();
    const db = nodeDb(pathJoin(dataDir, 'catalog.sqlite'));
    assert.ok(lastSweep(catalogOn(db))?.finished);
    db.close();
    assert.deepEqual(waits, [60_000, 3_600_000]);
  } finally {
    globalThis.setTimeout = real;
    rmSync(dataDir, { recursive: true, force: true, maxRetries: 5 });
  }
});
