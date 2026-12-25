// `bgc host export` and `bgc host import` (boardgamecommons#100): games in progress move to an empty host and play on there
// exactly as they would have on the first, and a file that can't be trusted to do that is refused.
import { after, before, test } from 'node:test';
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { chmodSync, cpSync, existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { gunzipSync, gzipSync } from 'node:zlib';
import { GAMES, Seat, api, cli, createTable, join as takeSeat, jsonOut, push, root, withStack, type Stack } from '../../../checks/lib.ts';
import { exportHost, importHost, startStack } from '../src/stack.ts';

const DAY = 86_400_000;
const tmp = mkdtempSync(join(tmpdir(), 'bgc-backup-'));
const oldHost = join(tmp, 'old');
const backup = join(tmp, 'host.bgcbackup');
const SEATS = { hearts: 4, hex: 2, terraces: 2, reversi: 2, chess: 2 };
type Game = { name: string; tableId: string; linkToken: string; tokens: string[] };
const games: Game[] = [];
let exported: Awaited<ReturnType<typeof cli>>;

/** Everything a client is sent, apart from the time it was sent and the clock, which a restore moves. */
const shown = ({ serverNowMs, turnDeadlineMs, ...frame }: any) => frame;

/** Each game's view from every seat a person holds, and from no seat. */
async function views(stack: Stack, game: Game) {
  const seats = game.tokens.map((token) => new Seat(stack, game.tableId, token));
  const frames = [];
  for (const seat of seats) frames.push(await seat.connect());
  const open = await api(stack, 'GET', `/api/v1/tables/${game.tableId}/public-frame`);
  assert.equal(open.status, 200);
  return { seats, frames, all: [...frames, open.body].map(shown) };
}

/** Plays `moves` more moves, always the first legal one, and returns every view after each. */
async function playOn(stack: Stack, game: Game, moves: number) {
  const { seats, frames, all } = await views(stack, game);
  const history: unknown[] = [all];
  let now = frames;
  for (let i = 0; i < moves; i++) {
    const at = now.findIndex((f) => f.legalMoves.length > 0);
    assert.ok(at >= 0, `${game.name}: somebody can move`);
    seats[at].send({ t: 'move', move: now[at].legalMoves[0], clientMoveId: `on-${now[at].seq}` });
    // Bots' moves come one frame each, with nothing to play until the last.
    let { seq } = now[at];
    do {
      ({ seq } = await seats[at].frameAtLeast(seq + 1));
      now = await Promise.all(seats.map((s) => s.frameAtLeast(seq)));
      seq = Math.max(...now.map((f) => f.seq));
      now = await Promise.all(seats.map((s) => s.frameAtLeast(seq)));
    } while (!now.some((f) => f.legalMoves.length > 0 || f.outcome));
    history.push(now.map(shown));
  }
  for (const seat of seats) seat.close();
  return history;
}

/** The backup's lines after `edit`, as a new file. */
function edited(name: string, edit: (lines: any[]) => any[]) {
  const file = join(tmp, name);
  const lines = gunzipSync(readFileSync(backup)).toString('utf8').trim().split('\n').map((l) => JSON.parse(l));
  writeFileSync(file, gzipSync(edit(lines).map((l) => `${JSON.stringify(l)}\n`).join('')));
  return file;
}

const refuses = async (file: string, dir: string, why: RegExp) => {
  await assert.rejects(importHost(file, dir), why);
  assert.deepEqual(readdirSync(dir), ['host.lock'], 'a refused import leaves nothing of the backup behind');
};

before(async () => {
  await withStack(async (stack) => {
    games.push(...await Promise.all(GAMES.map(async (name) => {
      const { linkToken } = await push(stack, `${root}/packages/games/${name}`);
      // Hearts has two people and two bots; the others two people. Hex is on a turn clock and a smaller board.
      const { tableId } = await createTable(stack, linkToken, SEATS[name], name === 'hearts' ? [2, 3] : [], name === 'hex' ? { turnSeconds: 3600, options: { size: 9 } } : {});
      const tokens = [(await takeSeat(stack, tableId, 'Ana')).token, (await takeSeat(stack, tableId, 'Ben')).token];
      const game = { name, tableId, linkToken, tokens };
      await playOn(stack, game, 5);
      return game;
    })));
    const talker = new Seat(stack, games[0].tableId, games[0].tokens[0]);
    await talker.connect();
    talker.send({ t: 'chat', text: 'back in a minute', clientMessageId: 'c1' });
    await talker.next((m) => m.t === 'chat');
    talker.close();

    const early = await cli(['host', 'export', stack.dataDir, backup]);
    assert.equal(early.code, 1);
    assert.match(early.stderr, /in use by a running host/);
    assert.equal(existsSync(backup), false);

    await stack.stop();
    cpSync(stack.dataDir, oldHost, { recursive: true });
  });
  exported = await cli(['host', 'export', oldHost, backup, '--json']);
  assert.equal(exported.code, 0, exported.stderr);
});
after(() => rmSync(tmp, { recursive: true, force: true, maxRetries: 5 }));

test('games in progress move to an empty host and play on with the same private views', async () => {
  const newHost = join(tmp, 'new');
  const imported = await cli(['host', 'import', backup, newHost, '--json']);
  assert.equal(imported.code, 0, imported.stderr);
  assert.deepEqual(jsonOut(imported), jsonOut(exported));
  assert.equal(jsonOut(imported).rooms, GAMES.length);

  // The first host starts again too, so each game goes on twice from the same point.
  const [first, second] = await Promise.all([startStack({ dataDir: oldHost }), startStack({ dataDir: newHost })]);
  try {
    for (const game of games) {
      const [there, here] = await Promise.all([playOn(first, game, 6), playOn(second, game, 6)]);
      assert.ok((there[0] as any[])[0].seq >= 5, `${game.name} was in progress`);
      assert.deepEqual(here, there, `${game.name} shows every seat the same after each move`);
      if (game.name === 'hearts') assert.notDeepEqual((here[0] as any[])[0].view, (here[0] as any[])[1].view, 'each hand is private');
    }
    // The option is saved twice: the room plays by one copy, and the catalogue shows the other.
    const hex = games[1];
    const there = (await api(first, 'GET', `/api/v1/tables/${hex.tableId}`)).body;
    const here = (await api(second, 'GET', `/api/v1/tables/${hex.tableId}`)).body;
    assert.deepEqual(here.changedOptions, there.changedOptions);
    assert.match(JSON.stringify(here.changedOptions), /9/);
    const { seats, frames } = await views(second, hex);
    assert.equal((frames[0].view as any).board.n, 9);
    for (const seat of seats) seat.close();
    const ana = new Seat(second, games[0].tableId, games[0].tokens[0]);
    const history = (ana.connect(), await ana.next((m) => m.t === 'chat-history')) as any;
    assert.deepEqual(history.messages.map((m: any) => m.text), ['back in a minute']);
    ana.close();
    // The private link still opens the game, and its files are there to start another table with.
    const fresh = await createTable(second, games[1].linkToken, 2, [1]);
    assert.equal((await takeSeat(second, fresh.tableId, 'Cai')).seat, 's0');
  } finally {
    await Promise.all([first.stop(), second.stop()]);
  }
});

test('the file is for its owner alone, and the command never prints what is in it', async () => {
  if (process.platform !== 'win32') assert.equal(statSync(backup).mode & 0o777, 0o600);
  const printed = exported.stdout + exported.stderr;
  for (const secret of games.flatMap((g) => [...g.tokens, g.linkToken])) assert.ok(!printed.includes(secret));
  await assert.rejects(exportHost(oldHost, backup), /already exists/);
});

test('an import closes its folder to other accounts, even one that was there already', { skip: process.platform === 'win32' }, async () => {
  const dir = join(tmp, 'open');
  mkdirSync(dir);
  chmodSync(dir, 0o755);
  await importHost(backup, dir);
  assert.equal(statSync(dir).mode & 0o777, 0o700);
});

test('a folder whose import was cut off is refused by hosts, exports and imports', async () => {
  const dir = join(tmp, 'cut-off');
  const child = spawn(process.execPath, [`${root}/packages/cli/src/main.ts`, 'host', 'import', backup, dir], { stdio: 'ignore', detached: true });
  const ended = new Promise((done) => child.on('exit', (code, signal) => done(signal)));
  while (!existsSync(join(dir, 'catalog.sqlite')) && child.exitCode === null) await new Promise((r) => setTimeout(r, 2));
  // The whole group on POSIX: Miniflare's own process would otherwise outlive the command.
  if (process.platform === 'win32') child.kill('SIGKILL');
  else process.kill(-child.pid!, 'SIGKILL');
  assert.equal(await ended, 'SIGKILL', 'the import was still running');
  await assert.rejects(startStack({ dataDir: dir }), /import that did not finish/);
  await assert.rejects(exportHost(dir, join(tmp, 'half')), /import that did not finish/);
  await assert.rejects(importHost(backup, dir), /not empty/);
});

test('two imports into one folder: one wins, and the other leaves its games alone', async () => {
  const dir = join(tmp, 'raced');
  const results = await Promise.allSettled([importHost(backup, dir), importHost(backup, dir)]);
  assert.deepEqual(results.map((r) => r.status).sort(), ['fulfilled', 'rejected']);
  assert.equal((await exportHost(dir, join(tmp, 'raced.bgcbackup'))).rooms, GAMES.length);
});

test('a host that fails to start lets go of its folder', async () => {
  const dir = join(tmp, 'corrupt');
  mkdirSync(dir);
  writeFileSync(join(dir, 'catalog.sqlite'), 'this is not a database, and it is long enough to be read as one'.repeat(20));
  await assert.rejects(startStack({ dataDir: dir }), /not a database/);
  await assert.rejects(startStack({ dataDir: dir }), /not a database/);
  await assert.rejects(exportHost(dir, join(tmp, 'corrupt.bgcbackup')), /not a database/);
});

test('a turn clock stops at the export and runs on from the import', async () => {
  const dir = join(tmp, 'later');
  // The same file, as if it had been made yesterday.
  const yesterday = edited('yesterday', ([header, ...lines]) => [
    { ...header, exportedAt: header.exportedAt - DAY },
    ...lines.map((l) => {
      if (l.room?.alarm == null) return l;
      const tables = l.room.tables.map((t: any) => (t.name !== 'kv' ? t : { ...t, rows: t.rows.map((r: any) => {
        if (r.k !== 'meta') return r;
        const meta = JSON.parse(r.v);
        return { ...r, v: JSON.stringify({ ...meta, turnDeadlineMs: meta.turnDeadlineMs - DAY }) };
      }) }));
      return { room: { ...l.room, alarm: l.room.alarm - DAY, tables } };
    }),
  ]);
  await importHost(yesterday, dir);
  const stack = await startStack({ dataDir: dir });
  try {
    const { frames, seats } = await views(stack, games[1]);
    const left = frames[0].turnDeadlineMs! - frames[0].serverNowMs!;
    assert.ok(left > 3_000_000 && left <= 3_600_000, `the hour's turn has ${left} ms left`);
    assert.ok(!frames[0].log.some((e) => e.events.some((ev) => ev.type === 'turn-timeout')), 'nobody was timed out while the host was away');
    for (const s of seats) s.close();
  } finally {
    await stack.stop();
  }
});

test('a question held open at the export goes on after the import with the clock it had', async () => {
  const dir = join(tmp, 'held');
  // The same file, as if it had been made yesterday, half a second before the room was to close a question somebody had left.
  const yesterday = edited('held-yesterday', ([header, ...lines]) => [
    { ...header, exportedAt: header.exportedAt - DAY },
    ...lines.map((l) => {
      if (l.room?.alarm == null) return l;
      const until = header.exportedAt - DAY + 500;
      const tables = l.room.tables.map((t: any) => (t.name !== 'kv' ? t : { ...t, rows: t.rows.map((r: any) => {
        if (r.k !== 'meta') return r;
        const meta = JSON.parse(r.v);
        const turnDeadlineMs = meta.turnDeadlineMs - DAY;
        return { ...r, v: JSON.stringify({ ...meta, turnDeadlineMs, alarmStage: 'timeout', hold: { until, then: turnDeadlineMs } }) };
      }) }));
      return { room: { ...l.room, alarm: until, tables } };
    }),
  ]);
  await importHost(yesterday, dir);
  const stack = await startStack({ dataDir: dir });
  try {
    await new Promise((r) => setTimeout(r, 1500)); // the hold ends
    const { frames, seats } = await views(stack, games[1]);
    assert.ok(!frames[0].log.some((e) => e.events.some((ev) => ev.type === 'turn-timeout')), 'the end of the hold is not the end of the turn');
    for (const s of seats) s.close();
  } finally {
    await stack.stop();
  }
});

test('a backup from an older Kit is brought up to date', async () => {
  const dir = join(tmp, 'older');
  cpSync(oldHost, dir, { recursive: true });
  const db = new DatabaseSync(join(dir, 'catalog.sqlite'));
  db.exec('ALTER TABLE tables DROP COLUMN started'); // an upgrade fills this one from `created`
  db.close();
  await exportHost(dir, join(tmp, 'older.bgcbackup'));
  await importHost(join(tmp, 'older.bgcbackup'), join(tmp, 'upgraded'));
  const upgraded = new DatabaseSync(join(tmp, 'upgraded', 'catalog.sqlite'), { readOnly: true });
  assert.deepEqual(upgraded.prepare('SELECT COUNT(*) AS n FROM tables WHERE started = created').get()!.n, GAMES.length);
  upgraded.close();
});

test('a file from a newer Kit, a damaged file and a folder in use are refused', async () => {
  const dir = join(tmp, 'refused');
  mkdirSync(dir);
  const newer = (name: string, from: string, to: string) => (t: any) => (t.name === name ? { ...t, create: t.create.replace(from, to) } : t);
  await refuses(edited('newer-column', ([h, ...rest]) => [{ ...h, catalog: h.catalog.map(newer('tables', 'seats INTEGER', 'tomorrow TEXT, seats INTEGER')) }, ...rest]), dir, /newer Kit \(.+\).*"tables\.tomorrow"/);
  await refuses(edited('newer-table', ([h, ...rest]) => [{ ...h, catalog: [...h.catalog, { name: 'guilds', create: 'CREATE TABLE guilds (id TEXT)' }] }, ...rest]), dir, /newer Kit/);
  await refuses(edited('newer-format', ([h, ...rest]) => [{ ...h, version: h.version + 1 }, ...rest]), dir, /newer Kit/);
  await refuses(edited('newer-room', (lines) => lines.map((l) => (l.room ? { room: { ...l.room, tables: l.room.tables.map((t: any) => ({ ...t, create: t.create.replace('(', '(tomorrow TEXT, ') })) } } : l))), dir, /newer Kit/);

  const mislabelled = (t: any) => ({ ...t, create: t.create.replace(/^CREATE TABLE "?\w+"?/, 'CREATE TABLE other') });
  await refuses(edited('mislabelled', ([h, ...rest]) => [{ ...h, catalog: h.catalog.map((t: any) => (t.name === 'tables' ? mislabelled(t) : t)) }, ...rest]), dir, /not a whole backup/);
  await refuses(edited('mislabelled-room', (lines) => lines.map((l) => (l.room ? { room: { ...l.room, tables: l.room.tables.map(mislabelled) } } : l))), dir, /damaged/);
  await refuses(edited('odd-column', (lines) => lines.map((l) => (l.of === 'tables' ? { ...l, row: { ...l.row, 'x") VALUES (1); --': 1 } } : l))), dir, /not a whole backup/);

  await refuses(edited('no-end', (lines) => lines.slice(0, -1)), dir, /not a whole backup/);
  await refuses(edited('one-short', (lines) => lines.filter((l) => l !== lines.find((x) => x.room))), dir, /not a whole backup/);
  const cut = join(tmp, 'cut');
  writeFileSync(cut, readFileSync(backup).subarray(0, -2000));
  await refuses(cut, dir, /not a whole backup/);
  writeFileSync(join(tmp, 'other'), 'not a backup');
  await refuses(join(tmp, 'other'), dir, /not a whole backup/);

  await assert.rejects(importHost(backup, oldHost), /not empty/);
  await assert.rejects(exportHost(dir, join(tmp, 'nothing')), /not a host's data folder/);
  const stack = await startStack({ dataDir: join(tmp, 'busy') });
  try {
    await assert.rejects(startStack({ dataDir: join(tmp, 'busy') }), /in use by a running host/);
  } finally {
    await stack.stop();
  }
});
