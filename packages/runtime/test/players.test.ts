// One player, several browsers, one seat (ADR 0009, boardgamecommons#109), through the calls the hosted host's private entrypoint makes.
import { after, test } from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { openCatalog } from '../src/catalog-node.ts';
import { MAX_BROWSERS, playerCalls, readTesterId } from '../src/players.ts';

const dir = mkdtempSync(join(tmpdir(), 'bgc-players-'));
after(() => rmSync(dir, { recursive: true, force: true }));
const id = () => randomUUID();
type Call = { tableId: string; op: string; body: any };

/** A catalogue with one Hex table, and rooms that answer as `rooms` says. */
function host(rooms: (call: Call) => { status: number; body?: any } | undefined = () => undefined) {
  const file = join(mkdtempSync(join(dir, 'c-')), 'catalog.sqlite');
  const catalog = openCatalog(file);
  const sqlite = new DatabaseSync(file);
  catalog.addVersion({ version_id: 'hex@1.0.0', game_id: 'hex', semver: '1.0.0', name: 'Hex', digest: 'd', ui: null, min_seats: 2, max_seats: 2, ai: null }, 'link');
  const table = (tableId: string) => catalog.addTable({ table_id: tableId, version_id: 'hex@1.0.0', link_token: 'link', seats: 2, bots: '[]', turn_seconds: null });
  const sit = (tableId: string, seat: string, nickname: string, tester_id: string | null = null) => {
    const token = randomUUID().replaceAll('-', '');
    catalog.addSeat({ token, table_id: tableId, seat, nickname, link_token: 'link', tester_id });
    return token;
  };
  table('t1');
  const asked: Call[] = [];
  const room = async (tableId: string, op: string, body?: any) => {
    asked.push({ tableId, op, body });
    const said = rooms({ tableId, op, body });
    if (said) return { body: {}, ...said };
    return { status: 200, body: op === 'bots' ? { bots: (JSON.parse(catalog.table(tableId)!.bots) as number[]).map((n) => `s${n}`) } : {} };
  };
  return { sqlite, catalog, table, sit, asked, calls: playerCalls({ catalog, room }) };
}
const result = async (claimed: Promise<{ result: string }[]>) => (await claimed)[0].result;

test('two browsers hold one seat, and ending one leaves the other its token', async () => {
  const { sqlite, catalog, sit, asked, calls } = host();
  const [sam, laptop, phone] = [id(), id(), id()];
  const token = sit('t1', 's0', 'Sam');
  catalog.addReclaimToken({ token_hash: 'h', code_hash: 'c', table_id: 't1', seat: 's0', expires: Date.now() + 1e6 });
  catalog.upsertPushSubscription({ table_id: 't1', seat: 's0', endpoint: 'https://push/laptop', p256dh: 'p', auth: 'a' });

  assert.equal(await result(calls.claimSeats(sam, laptop, [{ tableId: 't1', token }])), 'linked');
  assert.equal(await result(calls.claimSeats(sam, laptop, [{ tableId: 't1', token }])), 'linked', 'safe to repeat');
  assert.equal(catalog.seatFor('t1', token), 's0', 'the laptop plays on with the token it had');
  assert.equal(catalog.redeemReclaimToken('t1', 'h', 'token', Date.now(), 'new'), null, 'the recovery link made before is gone');
  const stored = JSON.stringify(sqlite.prepare('SELECT * FROM seats').all()) + JSON.stringify(sqlite.prepare('SELECT * FROM seat_devices').all());
  assert.ok(!stored.includes(token), 'the host keeps no linked token, only its hash');
  assert.equal(catalog.seatFor('t1', (sqlite.prepare('SELECT token FROM seats').get() as any).token), undefined, 'what stands in its place opens nothing');

  const opened = (await calls.openSeat(sam, phone, 't1'))!;
  assert.deepEqual([opened.seat, opened.nickname, opened.gameName], ['s0', 'Sam', 'Hex']);
  assert.notEqual(opened.token, token);
  catalog.upsertPushSubscription({ table_id: 't1', seat: 's0', endpoint: 'https://push/phone', p256dh: 'p', auth: 'a', device_id: phone });

  assert.deepEqual(await calls.endDevice(laptop), { finished: true });
  assert.equal(catalog.seatFor('t1', token), undefined);
  assert.equal(catalog.seatFor('t1', opened.token), 's0', 'the phone keeps the seat');
  assert.deepEqual(catalog.pushSubscriptionsForSeat('t1', 's0').map((s) => s.endpoint), ['https://push/phone']);
  assert.deepEqual(asked.filter((c) => c.op === 'disconnect').map((c) => c.body), [{ seat: 's0', device: '' }, { seat: 's0', device: laptop }], 'whoever was connected before the link connects again');
  assert.deepEqual(catalog.seatsAt('t1').map((s) => ({ ...s })), [{ seat: 's0', nickname: 'Sam' }]);
});

test('a claim says why a seat did not move', async () => {
  const { catalog, table, sit, calls } = host();
  const [sam, kit, laptop, phone] = [id(), id(), id(), id()];
  const [first, second] = [sit('t1', 's0', 'Sam'), sit('t1', 's1', 'Sam again')];
  assert.equal(await result(calls.claimSeats(sam, laptop, [{ tableId: 't1', token: first }])), 'linked');
  assert.equal(await result(calls.claimSeats(sam, phone, [{ tableId: 't1', token: second }])), 'other-seat');
  assert.equal(catalog.seatFor('t1', second), 's1', 'and it stays a guest seat');
  assert.equal(await result(calls.claimSeats(kit, id(), [{ tableId: 't1', token: first }])), 'other-player');
  assert.equal(await result(calls.claimSeats(kit, id(), [{ tableId: 't1', token: 'wrong' }])), 'not-held');
  assert.equal(await result(calls.claimSeats(kit, id(), [{ tableId: 'gone', token: 'wrong' }])), 'not-held');
  table('t2');
  const left = sit('t2', 's0', 'Sam');
  catalog.seatsToBots('t2', ['s0']);
  assert.equal(await result(calls.claimSeats(sam, laptop, [{ tableId: 't2', token: left }])), 'not-held', 'a bot has it');
});

test('a token the same player sends from a new sign-in moves to it', async () => {
  const { catalog, sit, asked, calls } = host();
  const [sam, before, later] = [id(), id(), id()];
  const token = sit('t1', 's0', 'Sam');
  await calls.claimSeats(sam, before, [{ tableId: 't1', token }]);
  catalog.upsertPushSubscription({ table_id: 't1', seat: 's0', endpoint: 'https://push/laptop', p256dh: 'p', auth: 'a', device_id: before });
  assert.equal(await result(calls.claimSeats(sam, later, [{ tableId: 't1', token }])), 'linked');
  assert.deepEqual(asked.filter((c) => c.op === 'disconnect').map((c) => c.body.device), ['', before], 'the earlier sign-in keeps no connection');
  assert.deepEqual(catalog.pushSubscriptionsForSeat('t1', 's0'), [], 'and no alerts');
  await calls.endDevice(before);
  assert.equal(catalog.seatFor('t1', token), 's0');
  await calls.endDevice(later);
  assert.equal(catalog.seatFor('t1', token), undefined);
});

test('a call that arrives after the ending is refused', async () => {
  const { sit, calls } = host();
  const [sam, laptop, phone] = [id(), id(), id()];
  const token = sit('t1', 's0', 'Sam');
  await calls.endDevice(phone);
  assert.equal(await result(calls.claimSeats(sam, phone, [{ tableId: 't1', token }])), 'ended');
  await calls.claimSeats(sam, laptop, [{ tableId: 't1', token }]);
  assert.equal(await calls.openSeat(sam, phone, 't1'), null);
  assert.equal(await calls.releaseSeat(sam, phone, 't1'), null);
  assert.deepEqual((await calls.seatsOf(sam, null, phone)).seats, []);
  await calls.forgetPlayer(sam);
  assert.equal(await calls.openSeat(sam, id(), 't1'), null);
});

test('the platform cannot open a seat its player does not have', async () => {
  const { sit, calls } = host();
  sit('t1', 's0', 'Sam');
  assert.equal(await calls.openSeat(id(), id(), 't1'), null);
  assert.equal(await calls.releaseSeat(id(), null, 't1'), null);
  await assert.rejects(calls.openSeat('x', id(), 't1'), /player id/);
});

test('an ending is not finished until the room has closed the connection', async () => {
  let down = true;
  const { catalog, sit, calls } = host(({ op }) => (op === 'disconnect' && down ? { status: 503 } : undefined));
  const [sam, laptop] = [id(), id()];
  const token = sit('t1', 's0', 'Sam');
  await calls.claimSeats(sam, laptop, [{ tableId: 't1', token }]);
  assert.deepEqual(await calls.endDevice(laptop), { finished: false });
  assert.equal(catalog.seatFor('t1', token), undefined, 'the token stops at once all the same');
  down = false;
  assert.deepEqual(await calls.endDevice(laptop), { finished: true });
});

test('the browser that opened the seat longest ago gives way', async () => {
  const { catalog, sit, asked, calls } = host();
  const [sam, first] = [id(), id()];
  const token = sit('t1', 's0', 'Sam');
  await calls.claimSeats(sam, first, [{ tableId: 't1', token }]);
  for (let i = 1; i < MAX_BROWSERS; i++) await calls.openSeat(sam, id(), 't1');
  assert.equal(catalog.seatFor('t1', token), 's0');
  await calls.openSeat(sam, id(), 't1');
  assert.equal(catalog.seatFor('t1', token), undefined);
  assert.deepEqual(asked.filter((c) => c.op === 'disconnect').map((c) => c.body.device), ['', first]);
});

test('a released seat is a guest seat in the browser that asked, and nowhere else', async () => {
  const { catalog, sit, calls } = host();
  const [sam, laptop, phone] = [id(), id(), id()];
  const old = sit('t1', 's0', 'Sam');
  await calls.claimSeats(sam, laptop, [{ tableId: 't1', token: old }]);
  const onPhone = (await calls.openSeat(sam, phone, 't1'))!;
  const guest = (await calls.releaseSeat(sam, phone, 't1'))!;
  assert.equal(catalog.seatFor('t1', guest.token!), 's0');
  for (const t of [old, onPhone.token]) assert.equal(catalog.seatFor('t1', t), undefined);
  assert.equal(await calls.openSeat(sam, laptop, 't1'), null);
  await calls.endDevice(phone);
  assert.equal(catalog.seatFor('t1', guest.token!), 's0', 'signing out does not touch a guest seat');
});

test('forgetting a player hands their games to bots, takes the name everywhere, and carries on after a failure', async () => {
  let down = true;
  const { sqlite, catalog, table, sit, asked, calls } = host(({ tableId, op }) => (tableId === 't2' && op === 'leave' && down ? { status: 503 } : undefined));
  const [sam, laptop, kit] = [id(), id(), id()];
  for (const t of ['t2', 'over', 'withdrawn']) table(t);
  catalog.addVersion({ version_id: 'hex@2.0.0', game_id: 'hex', semver: '2.0.0', name: 'Hex', digest: 'd', ui: null, min_seats: 2, max_seats: 2, ai: null }, 'link');
  sqlite.prepare("UPDATE tables SET version_id = 'hex@2.0.0' WHERE table_id = 'withdrawn'").run();
  const tables = ['t1', 't2', 'over', 'withdrawn'];
  const seats = tables.map((tableId) => ({ tableId, token: sit(tableId, 's0', 'Sam', 'sams-browser') }));
  for (const t of tables) sit(t, 's1', 'Kit');
  assert.deepEqual((await calls.claimSeats(sam, laptop, seats, 'sams-browser')).map((r) => r.result), Array(4).fill('linked'));
  catalog.recordMoves('over', 9, ['s0'], Date.now());
  catalog.revoke('hex@2.0.0', 'broken');
  catalog.block('kits-browser', catalog.players.blockIdentity('t1', 's0')!.id, 'Sam', 'b1', 'sams-browser');

  assert.deepEqual(await calls.forgetPlayer(sam), { finished: false }, 'one table did not answer');
  for (const { tableId, token } of seats) assert.equal(catalog.seatFor(tableId, token), undefined, 'no token outlives the account');
  assert.equal(catalog.table('t1')!.bots, '[0]');
  assert.deepEqual(asked.filter((c) => c.op === 'leave').map((c) => c.tableId), ['t1', 't2'], 'a finished or withdrawn game has nobody to replace');
  down = false;
  assert.deepEqual(await calls.forgetPlayer(sam), { finished: true });
  assert.deepEqual(await calls.forgetPlayer(sam), { finished: true }, 'safe to repeat');
  const left = JSON.stringify(['seats', 'blocks', 'push_subscriptions', 'seat_devices', 'player_browsers'].map((t) => sqlite.prepare(`SELECT * FROM ${t}`).all()));
  assert.ok(!left.includes('Sam'), left);
  assert.equal(sqlite.prepare('SELECT COUNT(*) AS n FROM seats WHERE player_id IS NOT NULL').get()!.n, 0);
  for (const t of tables) assert.equal(catalog.seatsAt(t).find((s) => s.seat === 's1')!.nickname, 'Kit', 'an opponent keeps their seat');
  assert.equal(catalog.keptApart('sams-browser', 't1'), null);
  assert.deepEqual(await calls.linkedPlayers(), []);
  assert.deepEqual(await calls.endedIds('player'), [sam]);
  void kit;
});

test('a block follows the account, and signing out is no way round it', async () => {
  const { catalog, table, sit, calls } = host();
  const [sam, kit] = [id(), id()];
  const [samOne, samTwo, kitOne] = [id(), id(), id()];
  await calls.claimSeats(sam, samOne, [{ tableId: 't1', token: sit('t1', 's0', 'Sam', 'sam-laptop') }], 'sam-laptop');
  await calls.claimSeats(kit, kitOne, [{ tableId: 't1', token: sit('t1', 's1', 'Kit', 'kit-laptop') }], 'kit-laptop');
  // Kit blocks Sam at the table they share.
  const { players } = catalog;
  catalog.block(players.blockIdentity('t1', 's1')!.id, players.blockIdentity('t1', 's0')!.id, 'Sam', 'b1', 'sam-laptop');
  table('t2');
  sit('t2', 's0', 'Kit', 'kit-laptop');
  assert.equal(catalog.keptApart('sam-laptop', 't2'), 'by-them', 'Kit sits there as a guest, in the browser where Kit is signed in');
  table('t3');
  await calls.claimSeats(kit, kitOne, [{ tableId: 't3', token: sit('t3', 's0', 'Kit', 'kit-laptop') }], 'kit-laptop');
  assert.equal(catalog.keptApart('sam-laptop', 't3'), 'by-them');
  assert.equal(catalog.keptApart('sam-phone', 't3'), null);
  await calls.seatsOf(sam, null, samTwo, 'sam-phone'); // Sam signs in on a phone
  assert.equal(catalog.keptApart('sam-phone', 't3'), 'by-them');
  await calls.endDevice(samOne);
  assert.equal(catalog.keptApart('sam-laptop', 't3'), 'by-them', 'signed out in the browser that was blocked');
  assert.deepEqual(catalog.blocksBy('kit-laptop').map((b) => b.nickname), ['Sam']);
  assert.equal(catalog.unblock('sam-laptop', 'b1'), false);
  assert.equal(catalog.unblock('kit-laptop', 'b1'), true);
  assert.equal(catalog.keptApart('sam-phone', 't3'), null);
  assert.equal(readTesterId(`player:${sam}`), null, 'no browser may call itself a player');
});

test('a block holds whoever arrives first, and whoever sits as a guest', async () => {
  const { catalog, table, sit, calls } = host();
  const [xia, yan] = [id(), id()];
  await calls.claimSeats(xia, id(), [{ tableId: 't1', token: sit('t1', 's0', 'Xia', 'xia-laptop') }], 'xia-laptop');
  await calls.claimSeats(yan, id(), [{ tableId: 't1', token: sit('t1', 's1', 'Yan', 'yan-laptop') }], 'yan-laptop');
  await calls.seatsOf(yan, null, id(), 'yan-phone');
  const { players } = catalog;
  catalog.block(players.blockIdentity('t1', 's0')!.id, players.blockIdentity('t1', 's1')!.id, 'Yan', 'b1', 'yan-laptop');
  // Nobody signs in at these tables. Zed was there first, and is nobody's business.
  for (const [n, [first, second]] of [['xia-laptop', 'yan-laptop'], ['yan-laptop', 'xia-laptop'], ['xia-laptop', 'yan-phone'], ['yan-phone', 'xia-laptop']].entries()) {
    const t = `wait-${n}`;
    table(t);
    sit(t, 's0', 'Zed', 'zed-laptop');
    assert.equal(catalog.keptApart(first, t), null);
    sit(t, 's1', 'Guest', first);
    assert.equal(catalog.keptApart(second, t), second === 'xia-laptop' ? 'by-me' : 'by-them', `${second} after ${first}`);
    assert.equal(catalog.keptApart('new-laptop', t), null);
  }
});

test('a block outlives the account it was about, and keeps no number of it', async () => {
  const { sqlite, catalog, sit, calls } = host();
  const [sam, kit] = [id(), id()];
  await calls.claimSeats(sam, id(), [{ tableId: 't1', token: sit('t1', 's0', 'Sam', 'sam-laptop') }], 'sam-laptop');
  await calls.claimSeats(kit, id(), [{ tableId: 't1', token: sit('t1', 's1', 'Kit', 'kit-laptop') }], 'kit-laptop');
  const { players } = catalog;
  catalog.block(players.blockIdentity('t1', 's1')!.id, players.blockIdentity('t1', 's0')!.id, 'Sam', 'b1', 'sam-laptop');
  await calls.forgetPlayer(sam);
  assert.ok(!JSON.stringify(sqlite.prepare('SELECT * FROM blocks').all()).includes(sam));
  assert.deepEqual(catalog.blocksBy('kit-laptop').map((b) => b.nickname), ['A player']);
  assert.equal(catalog.unblock('kit-laptop', 'b1'), true);
});

test('My Table lists the newest seat first, a page at a time', async () => {
  const { catalog, table, sit, calls } = host();
  const [sam, laptop, phone] = [id(), id(), id()];
  const seats = Array.from({ length: 101 }, (_, i) => (table(`n${i}`), { tableId: `n${i}`, token: sit(`n${i}`, 's0', 'Sam') }));
  await calls.claimSeats(sam, laptop, seats.slice(0, 100));
  await calls.claimSeats(sam, laptop, seats.slice(100));
  catalog.recordMoves('n100', 4, ['s0'], Date.now(), { s0: 7, s1: 2 });
  const page = await calls.seatsOf(sam, null, laptop);
  assert.equal(page.seats.length, 100);
  const [newest] = page.seats;
  assert.deepEqual([newest.tableId, newest.phase, newest.winners, newest.score, newest.open, newest.gameName], ['n100', 'ended', ['s0'], 7, true, 'Hex']);
  const rest = await calls.seatsOf(sam, page.next, phone);
  assert.deepEqual([rest.seats.map((s) => s.tableId), rest.next, rest.seats[0].open], [['n0'], null, false]);
  assert.ok(!JSON.stringify(page).includes(sam));
});

test('after a restore every browser can be ended, and what ended can be read back', async () => {
  const { catalog, table, sit, calls } = host();
  const [sam, laptop] = [id(), id()];
  const seats = Array.from({ length: 12 }, (_, i) => (table(`r${i}`), { tableId: `r${i}`, token: sit(`r${i}`, 's0', 'Sam') }));
  await calls.claimSeats(sam, laptop, seats);
  assert.deepEqual(await calls.linkedPlayers(), [sam]);
  assert.deepEqual(await calls.endAllDevices(), { finished: false }, 'a batch at a time');
  for (const { tableId, token } of seats) assert.equal(catalog.seatFor(tableId, token), undefined);
  assert.deepEqual(await calls.endAllDevices(), { finished: true });
  assert.deepEqual(await calls.endedIds('device'), [laptop]);
  await calls.endPasskey('a'.repeat(64));
  assert.deepEqual(await calls.endedIds('passkey'), ['a'.repeat(64)]);
  catalog.deleteOldRows({ recoveryCodes: 0, comments: 0, issueReports: 0, messageReports: 0, blocks: 0, waitlist: 0, endedIds: Date.now() + 1 }, Date.now(), 10);
  assert.deepEqual(await calls.endedIds('device'), []);
});
