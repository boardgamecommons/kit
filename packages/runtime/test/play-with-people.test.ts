// "Play with people" (boardgamecommons#117): strangers who arrive together share tables, a player who left never keeps one waiting, and a
// bot is only ever shown as a bot.
import { selectPart } from '../../../scripts/test-parts.ts';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join as pathJoin } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { test } from 'node:test';
import type { Pace } from '../../core/src/index.ts';
import { api, createTable, join, push, root, Seat, withStack, type Stack } from '../../../checks/lib.ts';
import { openCatalog } from '../src/catalog-node.ts';
import { base64UrlEncode } from '../src/push.ts';
import { startStack } from '../src/stack.ts';

const part = selectPart(import.meta.filename);

const HEX = `${root}/packages/games/hex`;
const play = (stack: Stack, link: string, who: string, pace: Pace = 'live') =>
  api(stack, 'POST', `/api/v1/links/${link}/play`, { nickname: who, testerId: `tester-${who}`, pace });
const seatAt = (stack: Stack, tableId: string, who: string) => api(stack, 'POST', `/api/v1/tables/${tableId}/join`, { nickname: who, testerId: `tester-${who}` });
const table = async (stack: Stack, id: string) => (await api(stack, 'GET', `/api/v1/tables/${id}`)).body;
const names = async (stack: Stack, id: string) => (await table(stack, id)).seats.map((s: any) => (s.bot ? 'bot' : s.nickname));
const until = async (what: string, ok: () => Promise<boolean> | boolean, ms = 8000) => {
  for (const end = Date.now() + ms; !(await ok()); await new Promise((r) => setTimeout(r, 50))) assert.ok(Date.now() < end, `never happened: ${what}`);
};
/** A player's connection, which gets the waiting table before it gets a frame. */
async function sit(stack: Stack, tableId: string, token: string) {
  const seat = new Seat(stack, tableId, token);
  void seat.connect().catch(() => {});
  await seat.next((m) => m.t === 'lobby' || m.t === 'frame' || m.t === 'revoked');
  return seat;
}
const lobbyOf = (seat: Seat) => (seat.messages.findLast((m) => m.t === 'lobby') as any)?.lobby;

if (part('finding')) test('50 people who arrive at once share the fewest tables, and nobody is seated twice', async () => {
  await withStack(async (stack) => {
    for (const [game, seats] of [['hex', 2], ['hearts', 4]] as const) {
      const { linkToken } = await push(stack, `${root}/packages/games/${game}`);
      const all = await Promise.all(Array.from({ length: 50 }, (_, i) => play(stack, linkToken, `P${i}`)));
      assert.deepEqual(all.filter((r) => r.status !== 200).map((r) => r.body), []);
      assert.equal(new Set(all.map((r) => r.body.tableId)).size, Math.ceil(50 / seats), `${game}: the fewest tables`);
      assert.equal(all.filter((r) => r.body.opened).length, Math.ceil(50 / seats));
      assert.equal(new Set(all.map((r) => `${r.body.tableId} ${r.body.seat}`)).size, 50, 'no seat was given twice');
      const seated = (await Promise.all([...new Set(all.map((r) => r.body.tableId))].map((id) => names(stack, id)))).flat().filter(Boolean);
      assert.deepEqual(seated.sort(), Array.from({ length: 50 }, (_, i) => `P${i}`).sort(), 'everyone sits once');
      const phases = await Promise.all([...new Set(all.map((r) => r.body.tableId))].map(async (id) => (await table(stack, id)).phase));
      assert.equal(phases.filter((p) => p === 'waiting').length, 50 % seats ? 1 : 0, 'every full table has started');
      // The 50 testers a private link allows are the Designer's own. Strangers are not among them.
      assert.equal((await play(stack, linkToken, 'P50')).status, 200, 'the 51st player');
      const { tableId } = await createTable(stack, linkToken, seats, [], { visibility: 'public', testerId: 'tester-host' });
      assert.equal((await seatAt(stack, tableId, 'Host')).status, 200, 'and at a public table made by hand');
      assert.equal((await api(stack, 'GET', `/api/v1/links/${linkToken}`)).body.testersUsed, 0);
    }
  });
});

if (part('finding')) test('finding a table', async (t) => {
  await withStack(async (stack) => {
    const [hex, hearts] = [(await push(stack, HEX)).linkToken, (await push(stack, `${root}/packages/games/hearts`)).linkToken];
    await t.test('the number of people playing is a real one, and nothing at all below three', async () => {
      const linkToken = hex;
      const playing = async () => (await api(stack, 'GET', `/api/v1/links/${linkToken}`)).body.playing;
      assert.equal(await playing(), null);
      const seats: Seat[] = [];
      const move = async (seat: Seat) => {
        const f = await seat.frameAtLeast(0);
        seat.send({ t: 'move', move: f.legalMoves[0], clientMoveId: `m${seats.length}` });
        await seat.frameAtLeast(f.seq + 1);
      };
      const game = async (n: number) => {
        const [a, b] = [(await play(stack, linkToken, `A${n}`)).body, (await play(stack, linkToken, `B${n}`)).body];
        const pair = [new Seat(stack, a.tableId, a.token), new Seat(stack, b.tableId, b.token)];
        seats.push(...pair);
        const [f] = await Promise.all(pair.map((s) => s.connect()));
        await move(f.activeSeats.includes('s0') ? pair[0] : pair[1]);
      };
      await game(1);
      assert.equal(await playing(), null, 'two are too few to say');
      await game(2);
      assert.equal(await playing(), 4);
      // Two bots and a person are one person.
      const solo = await createTable(stack, linkToken, 2, [1], { visibility: 'public' });
      await join(stack, solo.tableId, 'Solo');
      assert.equal(await playing(), 4);
      for (const s of seats) s.close();
    });
    await t.test('one person pressing many times has one seat, and never sits down with themselves', async () => {
      const linkToken = hex;
      const presses = await Promise.all(Array.from({ length: 8 }, () => play(stack, linkToken, 'Ana')));
      assert.equal(new Set(presses.map((r) => `${r.body.tableId} ${r.body.token}`)).size, 1);
      assert.equal(presses.filter((r) => r.body.again).length, 7);
      const slow = await play(stack, linkToken, 'Ana', 'slow');
      assert.notEqual(slow.body.tableId, presses[0].body.tableId, 'the other pace is another table');
      const ben = await play(stack, linkToken, 'Ben');
      assert.equal(ben.body.tableId, presses[0].body.tableId);
      const [live, long] = await Promise.all([table(stack, ben.body.tableId), table(stack, slow.body.tableId)]);
      assert.deepEqual([live.phase, live.pace, live.turnSeconds, long.phase, long.pace, long.turnSeconds], ['live', 'live', 120, 'waiting', 'slow', 86_400]);
      // What a page must send.
      for (const [body, status] of [[{ nickname: 'Cy', pace: 'live' }, 400], [{ nickname: 'Cy', testerId: 'tester-cy' }, 400], [{ testerId: 'tester-cy', pace: 'live' }, 400]] as const)
        assert.equal((await api(stack, 'POST', `/api/v1/links/${linkToken}/play`, body)).status, status);
      assert.equal((await api(stack, 'POST', '/api/v1/links/nowhere/play', {})).status, 404);
    });
    await t.test('it skips blocked people, changed options, private tables and hosts who left', async () => {
      const linkToken = hex;
      await seatAt(stack, (await createTable(stack, linkToken, 2)).tableId, 'Private');
      await seatAt(stack, (await createTable(stack, linkToken, 2, [], { visibility: 'public', options: { size: 13 } })).tableId, 'Bigger');
      // Ana blocks Ben, whom she met at a game.
      const met = await createTable(stack, linkToken, 2, [], { visibility: 'public' });
      const ana = (await seatAt(stack, met.tableId, 'Ana')).body;
      await seatAt(stack, met.tableId, 'Ben');
      assert.equal((await api(stack, 'POST', `/api/v1/tables/${met.tableId}/block`, { token: ana.token, seat: 's1', testerId: 'tester-Ana' })).status, 200);
      const waiting = (await play(stack, linkToken, 'Ana')).body;
      const ben = (await play(stack, linkToken, 'Ben')).body;
      assert.notEqual(ben.tableId, waiting.tableId, 'nor does the person who was blocked meet the one who blocked them');
      assert.equal((await play(stack, linkToken, 'Cy')).body.tableId, waiting.tableId, 'the oldest table comes first');
      // Eli made a table by hand and is there, so it comes before Ben's only if it is older.
      assert.equal((await play(stack, linkToken, 'Dee')).body.tableId, ben.tableId);
      const byHand = await createTable(stack, linkToken, 2, [], { visibility: 'public' });
      const eli = await sit(stack, byHand.tableId, (await seatAt(stack, byHand.tableId, 'Eli')).body.token);
      assert.equal((await play(stack, linkToken, 'Fay')).body.tableId, byHand.tableId);
      eli.close();
    });
    await t.test('leaving a table that waits opens the seat again, and the next person has nothing of the last', async () => {
      const linkToken = hearts;
      const [gia, hal] = [(await play(stack, linkToken, 'Gia')).body, (await play(stack, linkToken, 'Hal')).body];
      const [g, h] = [await sit(stack, gia.tableId, gia.token), await sit(stack, hal.tableId, hal.token)];
      g.send({ t: 'chat', text: 'hello', clientMessageId: 'c1' });
      const refused = await g.next((m) => m.t === 'error');
      assert.match((refused as any).error, /Chat opens when the match starts/);
      assert.equal(lobbyOf(h).host, 's0');
      const left = await api(stack, 'POST', `/api/v1/tables/${gia.tableId}/leave`, { token: gia.token });
      assert.deepEqual([left.status, left.body.released, left.body.bots], [200, true, []]);
      await until('Hal hears that the seat is open', () => lobbyOf(h).host === 's1' && !lobbyOf(h).seatNames.s0);
      assert.deepEqual(await names(stack, gia.tableId), [null, 'Hal', null, null], 'open, and not a bot’s');
      assert.equal((await api(stack, 'POST', `/api/v1/tables/${gia.tableId}/leave`, { token: gia.token })).status, 403, 'the old token opens nothing');
      const ivy = (await play(stack, linkToken, 'Ivy')).body;
      assert.deepEqual([ivy.tableId, ivy.seat], [gia.tableId, 's0']);
      // The first person seated runs the table: they may fill it with bots, which are shown as bots.
      assert.equal((await api(stack, 'POST', `/api/v1/tables/${gia.tableId}/leave`, { token: hal.token })).status, 200);
      assert.equal((await api(stack, 'POST', `/api/v1/tables/${gia.tableId}/start`, { token: ivy.token })).status, 200);
      assert.deepEqual(await names(stack, gia.tableId), ['Ivy', 'bot', 'bot', 'bot']);
      g.close();
      h.close();
    });
  });
});

if (part('finding')) test('people who are not there', async (t) => {
  await withStack(async (stack) => {
    const hex = (await push(stack, HEX)).linkToken;
    await t.test('whoever closed the page gives way to the next person, and whoever is there stays', async () => {
      const linkToken = hex;
      const gone = (await play(stack, linkToken, 'Gone')).body;
      const page = await sit(stack, gone.tableId, gone.token);
      page.close();
      await new Promise((r) => setTimeout(r, 1700));
      const ana = (await play(stack, linkToken, 'Ana')).body;
      assert.equal(ana.tableId, gone.tableId);
      assert.deepEqual([(await table(stack, ana.tableId)).phase, (await names(stack, ana.tableId)).filter(Boolean)], ['waiting', ['Ana']], 'nobody plays someone who left');
      const a = await sit(stack, ana.tableId, ana.token);
      await new Promise((r) => setTimeout(r, 1700));
      const ben = (await play(stack, linkToken, 'Ben')).body;
      assert.equal(ben.tableId, ana.tableId);
      assert.equal((await table(stack, ana.tableId)).phase, 'live', 'she was there all along');
      a.close();
      // Taking your time, nobody has to stay.
      const slow = (await play(stack, linkToken, 'Dee', 'slow')).body;
      await new Promise((r) => setTimeout(r, 1700));
      await play(stack, linkToken, 'Eli', 'slow');
      assert.deepEqual((await names(stack, slow.tableId)).sort(), ['Dee', 'Eli']);
    });
    await t.test('after the start, a player who never comes loses the seat to a bot, and one who is only slow does not', async () => {
      const linkToken = hex;
      const start = async (first: string, second: string) => {
        const [a, b] = [(await play(stack, linkToken, first)).body, (await play(stack, linkToken, second)).body];
        assert.equal(a.tableId, b.tableId);
        return { a, b, id: a.tableId };
      };
      const away = await start('Away', 'Ana');
      const ana = await sit(stack, away.id, away.b.token);
      await until('a bot has the seat', async () => (await names(stack, away.id)).includes('bot'));
      assert.deepEqual(await names(stack, away.id), ['bot', 'Ana']);
      const log = (await api(stack, 'GET', `/api/v1/tables/${away.id}/log`)).body.log;
      assert.ok(log.some((e: any) => e.events.some((x: any) => /did not arrive \(bot took over\)/.test(x.summary))), 'and the log says so');
      ana.close();

      const here = await start('Slow', 'Ben');
      const [slow, ben] = [await sit(stack, here.id, here.a.token), await sit(stack, here.id, here.b.token)];
      await new Promise((r) => setTimeout(r, 2500));
      assert.deepEqual(await names(stack, here.id), ['Slow', 'Ben'], 'nobody who is there is removed');
      slow.close();
      ben.close();
    });
  }, { paces: { live: { goneMs: 1500, goneWithAlertsMs: 60_000, firstMoveSeconds: 1, turnSeconds: 20 } } });
});

if (part('finding')) test('a late report that a seat was given up never takes it from the next player', () => {
  const c = openCatalog(':memory:');
  c.addTable({ table_id: 't', version_id: 'v', link_token: 'l', seats: 2, bots: '[]', turn_seconds: 120, visibility: 'public', pace: 'live' });
  c.addSeat({ token: 'a', table_id: 't', seat: 's0', nickname: 'Ana', link_token: 'l', joined: 1 });
  c.releaseSeats('t', [{ seat: 's0', joined: 1 }]);
  assert.deepEqual(c.seatsAt('t'), []);
  c.addSeat({ token: 'b', table_id: 't', seat: 's0', nickname: 'Ben', link_token: 'l', joined: 2 });
  c.releaseSeats('t', [{ seat: 's0', joined: 1 }]);
  assert.equal(c.seatFor('t', 'b'), 's0');
  c.close();
});

if (part('waiting')) test('someone who waits elsewhere is told when a person sits down and when the game starts, and keeps the seat longer', async () => {
  const sent: string[] = [];
  const dataDir = mkdtempSync(pathJoin(tmpdir(), 'bgc-people-'));
  const stack = await startStack({ dataDir, push: { send: async (r) => (sent.push(`${r.seat} ${r.payload.kind}`), { status: 201 }) }, paces: { live: { goneMs: 0, goneWithAlertsMs: 60_000 } } });
  try {
    const { linkToken } = await push(stack, `${root}/packages/games/hearts`);
    const ana = (await play(stack, linkToken, 'Ana')).body;
    const keys = (await crypto.subtle.generateKey({ name: 'ECDH', namedCurve: 'P-256' }, true, ['deriveBits'])).publicKey;
    const subscription = { endpoint: 'https://fcm.googleapis.com/fcm/send/ana', keys: { p256dh: base64UrlEncode(new Uint8Array(await crypto.subtle.exportKey('raw', keys))), auth: base64UrlEncode(new Uint8Array(16)) } };
    assert.equal((await api(stack, 'PUT', `/api/v1/tables/${ana.tableId}/push-subscription`, { token: ana.token, subscription })).status, 200);
    await new Promise((r) => setTimeout(r, 20));
    for (let i = 0; i < 3; i++) {
      const { tableId, token } = (await play(stack, linkToken, 'Ben')).body;
      assert.equal((await api(stack, 'POST', `/api/v1/tables/${tableId}/leave`, { token })).status, 200);
    }
    await until('one alert', () => sent.length > 0);
    assert.deepEqual(sent, ['s0 seated'], 'someone who comes and goes calls her once');
    const seats: Seat[] = [];
    for (const who of ['Ben', 'Cy', 'Dee']) {
      const { tableId, token } = (await play(stack, linkToken, who)).body;
      assert.equal(tableId, ana.tableId);
      seats.push(await sit(stack, tableId, token));
    }
    assert.deepEqual(await names(stack, ana.tableId), ['Ana', 'Ben', 'Cy', 'Dee']);
    await until('three alerts', () => sent.length >= 3);
    // Hearts begins with everyone passing cards, so the last one is that it is Ana's turn, and only that.
    assert.deepEqual(sent, ['s0 seated', 's0 seated', 's0 turn']);
    for (const s of seats) s.close();

    // In Terraces the first seat moves first, so whoever waits in the second is only told that it has begun.
    const terraces = (await push(stack, `${root}/packages/games/terraces`)).linkToken;
    const { tableId } = await createTable(stack, terraces, 3, [], { visibility: 'public', turnSeconds: 86_400 });
    await seatAt(stack, tableId, 'Fin');
    const eve = (await seatAt(stack, tableId, 'Eve')).body;
    assert.equal((await api(stack, 'PUT', `/api/v1/tables/${tableId}/push-subscription`, { token: eve.token, subscription })).status, 200);
    sent.length = 0;
    assert.equal((await play(stack, terraces, 'Gus', 'slow')).body.tableId, tableId);
    await until('that it has begun', () => sent.length > 0);
    assert.deepEqual(sent, ['s1 started']);
  } finally {
    await stack.stop();
    rmSync(dataDir, { recursive: true, force: true });
  }
});

if (part('waiting')) test('a press that went wrong', async (t) => {
  await withStack(async (stack) => {
    const { linkToken, versionId } = await push(stack, HEX);
    await t.test('a player whose answer was lost gets the same seat, also when the match has started, until they open it', async () => {
      const ana = (await play(stack, linkToken, 'Ana')).body;
      const ben = (await play(stack, linkToken, 'Ben')).body;
      assert.equal((await table(stack, ben.tableId)).phase, 'live');
      for (const [who, first] of [['Ben', ben], ['Ana', ana]] as const) {
        const again = (await play(stack, linkToken, who)).body;
        assert.deepEqual([again.tableId, again.token, again.again], [first.tableId, first.token, true]);
      }
      const page = await sit(stack, ben.tableId, ben.token);
      const next = (await play(stack, linkToken, 'Ben')).body;
      assert.notEqual(next.tableId, ben.tableId, 'he is playing that one, and asks for another');
      page.close();
      await api(stack, 'POST', `/api/v1/tables/${next.tableId}/leave`, { token: next.token });
    });
    await t.test('a table whose room was never made stops nobody', async () => {
      const db = new DatabaseSync(pathJoin(stack.dataDir, 'catalog.sqlite'));
      const half = (id: string) => db.prepare("INSERT INTO tables (table_id, version_id, link_token, seats, bots, turn_seconds, visibility, created, pace) VALUES (?, ?, ?, 2, '[]', 120, 'public', ?, 'live')").run(id, versionId, linkToken, Date.now() - 3_600_000);
      half('half-empty');
      half('half-taken');
      db.prepare("INSERT INTO seats (token, table_id, seat, nickname, link_token, joined, tester_id) VALUES ('half', 'half-taken', 's0', 'Cy', ?, ?, 'tester-Cy')").run(linkToken, Date.now() - 3_600_000);
      const both = await Promise.all([play(stack, linkToken, 'Cy'), play(stack, linkToken, 'Dee')]);
      assert.deepEqual(both.map((r) => r.status), [200, 200]);
      assert.equal(both[0].body.tableId, both[1].body.tableId);
      assert.equal((await table(stack, both[0].body.tableId)).phase, 'live');
      assert.deepEqual(db.prepare("SELECT table_id FROM tables WHERE table_id LIKE 'half-%'").all(), []);
      // The host may also have stopped before the room heard of a seat, or before the catalogue heard that the match had started.
      const eli = (await play(stack, linkToken, 'Eli')).body;
      db.prepare("INSERT INTO seats (token, table_id, seat, nickname, link_token, joined, tester_id) VALUES ('unheard', ?, 's1', 'Fay', ?, ?, 'tester-Fay')").run(eli.tableId, linkToken, Date.now());
      const fay = (await play(stack, linkToken, 'Fay')).body;
      assert.deepEqual([fay.tableId, fay.token], [eli.tableId, 'unheard']);
      assert.equal((await table(stack, eli.tableId)).phase, 'live');
      db.prepare('UPDATE tables SET started = NULL WHERE table_id = ?').run(eli.tableId);
      assert.equal((await play(stack, linkToken, 'Eli')).body.token, eli.token);
      assert.equal((await table(stack, eli.tableId)).phase, 'live');
      db.close();
    });
    await t.test('a withdrawn version seats nobody', async () => {
      const gil = (await play(stack, linkToken, 'Gil', 'slow')).body;
      assert.equal((await api(stack, 'POST', `/api/v1/versions/${encodeURIComponent(versionId)}/revoke`, { reason: 'broken' })).status, 200);
      for (const who of ['Gil', 'Hal']) assert.equal((await play(stack, linkToken, who, 'slow')).status, 410);
      assert.deepEqual(await names(stack, gil.tableId), ['Gil', null]);
    });
  });
});

if (part('waiting')) test('strangers have no hold over each other', async (t) => {
  await withStack(async (stack) => {
    const [hex, hearts] = [(await push(stack, HEX)).linkToken, (await push(stack, `${root}/packages/games/hearts`)).linkToken];
    await t.test('nobody gets a link to a seat that is not theirs', async () => {
      const [ana, ben] = [(await play(stack, hex, 'Ana')).body, (await play(stack, hex, 'Ben')).body];
      const byHand = await createTable(stack, hex, 2, [], { visibility: 'public' });
      const [cy] = [(await seatAt(stack, byHand.tableId, 'Cy')).body, await seatAt(stack, byHand.tableId, 'Dee')];
      for (const first of [ana, { ...cy, tableId: byHand.tableId }]) {
        const r = await api(stack, 'POST', `/api/v1/tables/${first.tableId}/seats/s1/reissue`, { token: first.token });
        assert.deepEqual([r.status, r.body.code, r.body.reclaimUrl], [403, 'PUBLIC_TABLE', undefined]);
      }
      const page = await sit(stack, ben.tableId, ben.token);
      assert.ok(page.messages.some((m) => m.t === 'frame'), 'the seat is still theirs');
      page.close();
    });
    await t.test('a block made while they wait keeps the match from starting with both', async () => {
      const [ana, ben, cy] = [(await play(stack, hearts, 'Ana')).body, (await play(stack, hearts, 'Ben')).body, (await play(stack, hearts, 'Cy')).body];
      assert.equal(new Set([ana, ben, cy].map((p) => p.tableId)).size, 1);
      const page = await sit(stack, ana.tableId, ana.token);
      const blocked = await api(stack, 'POST', `/api/v1/tables/${ana.tableId}/block`, { token: ana.token, seat: ben.seat, testerId: 'tester-Ana' });
      assert.deepEqual([blocked.status, blocked.body.released], [200, true]);
      await until('her page hears it', () => page.messages.some((m) => m.t === 'revoked' && m.kind === 'released'));
      assert.deepEqual(await names(stack, ana.tableId), [null, 'Ben', 'Cy', null]);
      const next = (await play(stack, hearts, 'Ana')).body;
      assert.notEqual(next.tableId, ben.tableId);
      // Cy and Ben still wait together, and meet in a game of Hex, where Cy blocks him.
      const met = await createTable(stack, hex, 2);
      const atHex = (await seatAt(stack, met.tableId, 'Cy')).body;
      await seatAt(stack, met.tableId, 'Ben');
      const elsewhere = await api(stack, 'POST', `/api/v1/tables/${met.tableId}/block`, { token: atHex.token, seat: 's1', testerId: 'tester-Cy' });
      assert.deepEqual([elsewhere.status, elsewhere.body.released], [200, undefined], 'this match goes on');
      assert.deepEqual(await names(stack, ben.tableId), [null, 'Ben', null, null], 'but Cy no longer waits with Ben');
      assert.equal((await play(stack, hearts, 'Cy')).body.tableId, next.tableId);
      // Even if the room could not be told at the time, the next press moves on.
      const db = new DatabaseSync(pathJoin(stack.dataDir, 'catalog.sqlite'));
      db.prepare("INSERT INTO blocks (block_id, blocker, blocked, nickname, created) VALUES ('late', 'tester-Ana', 'tester-Cy', 'Cy', 1)").run();
      db.close();
      const cyNow = (await play(stack, hearts, 'Cy')).body;
      assert.deepEqual([next.tableId, ben.tableId].includes(cyNow.tableId), false);
      assert.deepEqual((await names(stack, next.tableId)).filter(Boolean), ['Ana']);
    });
  });
});

if (part('waiting')) test('at a public table made by hand', async (t) => {
  await withStack(async (stack) => {
    const { linkToken } = await push(stack, HEX);
    const make = async (who: string, extra = {}) => {
      const { tableId } = await createTable(stack, linkToken, 2, [], { visibility: 'public', ...extra });
      return { tableId, ...(await seatAt(stack, tableId, who)).body };
    };
    await t.test('its maker, once gone, leaves nobody waiting for them', async () => {
      const gone = await make('Gone');
      assert.deepEqual([(await table(stack, gone.tableId)).pace, (await table(stack, gone.tableId)).turnSeconds], ['live', null], 'its own clock, which is none');
      await new Promise((r) => setTimeout(r, 1700));
      const ana = (await play(stack, linkToken, 'Ana')).body;
      assert.equal(ana.tableId, gone.tableId);
      assert.deepEqual((await names(stack, ana.tableId)).filter(Boolean), ['Ana']);
      await play(stack, linkToken, 'Ben');
    });
    await t.test('a player who never comes loses the seat, whoever moves first', async () => {
      const cy = await make('Cy');
      const dee = (await play(stack, linkToken, 'Dee')).body;
      assert.equal(dee.tableId, cy.tableId);
      const page = await sit(stack, cy.tableId, cy.token);
      const f = await page.frameAtLeast(0);
      await new Promise((r) => setTimeout(r, 1500));
      assert.deepEqual(await names(stack, cy.tableId), ['Cy', 'Dee'], 'nobody is waiting for Dee yet');
      page.send({ t: 'move', move: f.legalMoves[0], clientMoveId: 'm1' });
      await until('a bot has the seat', async () => (await names(stack, cy.tableId)).includes('bot'));
      assert.deepEqual(await names(stack, cy.tableId), ['Cy', 'bot']);
      page.close();
    });
    await t.test('one made to take your time keeps its players', async () => {
      const eli = await make('Eli', { turnSeconds: 86_400 });
      await new Promise((r) => setTimeout(r, 1700));
      const fay = (await play(stack, linkToken, 'Fay', 'slow')).body;
      assert.equal(fay.tableId, eli.tableId);
      assert.deepEqual(await names(stack, eli.tableId), ['Eli', 'Fay']);
    });
  }, { paces: { live: { goneMs: 1500, goneWithAlertsMs: 60_000, firstMoveSeconds: 1, turnSeconds: 20 } } });
});

if (part('waiting')) test('a catalogue from before this gains its columns, and its waiting tables are left alone', () => {
  const dir = mkdtempSync(pathJoin(tmpdir(), 'bgc-people-old-'));
  const file = pathJoin(dir, 'catalog.sqlite');
  try {
    const before = openCatalog(file);
    before.addVersion({ version_id: 'hex@1.0.0', game_id: 'hex', semver: '1.0.0', name: 'Hex', digest: 'd', ui: null, min_seats: 2, max_seats: 2, ai: null }, 'link');
    before.addTable({ table_id: 'old', version_id: 'hex@1.0.0', link_token: 'link', seats: 2, bots: '[]', turn_seconds: null, visibility: 'public' });
    before.close();
    const db = new DatabaseSync(file);
    db.exec("ALTER TABLE tables DROP COLUMN pace; ALTER TABLE tables DROP COLUMN here; UPDATE games SET listed_name = 'Hex'");
    db.close();
    const c = openCatalog(file);
    assert.deepEqual([c.table('old')!.pace, c.table('old')!.here], [null, null]);
    assert.deepEqual(c.waitingTables('hex', 'live'), [], 'its room has none of the rules for strangers');
    c.addTable({ table_id: 'new', version_id: 'hex@1.0.0', link_token: 'link', seats: 2, bots: '[]', turn_seconds: 120, visibility: 'public', pace: 'live' });
    assert.deepEqual(c.waitingTables('hex', 'live').map((t) => t.table_id), ['new']);
    c.recordMoves('new', 1, null, Date.now(), null, 2);
    assert.equal(c.playingNow('hex'), null);
    c.close();
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});
