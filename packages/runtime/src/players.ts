// Seats that belong to an account (ADR 0009). The host knows an account only as an opaque player id, and each of its signed-in
// browsers as a device id. Both come through a private entrypoint of the hosted host, never the public API. Each browser has a
// token of its own for the seat, so one can be ended and the rest play on.
import { sha256Hex } from '@boardgamecommons/core';
import type { Arg, Catalog, Db } from './catalog.ts';
import { fault, log } from './log.ts';

/** Browsers that may hold one seat. The one that opened it longest ago gives way. */
export const MAX_BROWSERS = 10;
const PAGE = 100;
/** Seats one call forgets or closes. The caller asks again until the answer is finished. */
const BATCH = 10;

export type Browser = { deviceId: string; /** The id it joins tables with, so that blocks can follow the player. */ testerId?: string | null };
export type EndedKind = 'device' | 'player' | 'passkey';
/** Who a seat token speaks for. A guest's seat has no player and no device. */
export type Holder = { seat: string; nickname: string; playerId: string | null; deviceId: string | null };
export type Claim = { tableId: string; token: string };
/** `ended`: this browser or player was signed out or deleted before the call came. */
export type ClaimResult = 'linked' | 'not-held' | 'other-player' | 'other-seat' | 'ended';
export type PlayerSeat = {
  tableId: string;
  seat: string;
  nickname: string;
  gameId: string;
  gameName: string;
  versionId: string;
  phase: 'waiting' | 'live' | 'ended';
  /** A bot plays the seat now. */
  bot: boolean;
  withdrawn: boolean;
  /** Whether the asking browser has a token for it. */
  open: boolean;
  created: number;
  lastMove: number | null;
  ended: number | null;
  winners: string[] | null;
  score: number | null;
};
type Row = { table_id: string; seat: string; device_id: string };

/** The id a browser joins tables with. One that reads like a player's is refused: only the private entrypoint may name a player. */
export function readTesterId(raw: unknown): string | null {
  const id = typeof raw === 'string' ? raw.trim().slice(0, 128) : '';
  return id && !id.startsWith(PLAYER) ? id : null;
}

/** Takes the place of a seat's own token. No token has a colon, and `holder` refuses one that does. */
export const opensNothing = (why: 'linked' | 'revoked') => `${why}:${crypto.randomUUID()}`;
const PLAYER = 'player:';
export const asPlayer = (playerId: string) => PLAYER + playerId;
/** Stands for whoever is connected at a seat when it is linked. They all connect again, and only those whose token still opens the seat get in. */
const EVERYONE = '';
/** What a blocked player is called once their account is gone. */
const FORGOTTEN = 'A player';

export const PLAYERS_SCHEMA = `
  CREATE TABLE IF NOT EXISTS seat_devices (token_hash TEXT PRIMARY KEY, table_id TEXT NOT NULL, seat TEXT NOT NULL, device_id TEXT NOT NULL,
    created INTEGER NOT NULL, ended INTEGER, UNIQUE (table_id, seat, device_id));
  CREATE INDEX IF NOT EXISTS idx_seat_devices_device ON seat_devices(device_id);
  CREATE INDEX IF NOT EXISTS idx_seat_devices_ended ON seat_devices(ended) WHERE ended IS NOT NULL;
  CREATE TABLE IF NOT EXISTS player_browsers (device_id TEXT PRIMARY KEY, player_id TEXT NOT NULL, tester_id TEXT);
  CREATE INDEX IF NOT EXISTS idx_player_browsers_player ON player_browsers(player_id);
  CREATE INDEX IF NOT EXISTS idx_player_browsers_tester ON player_browsers(tester_id);
  CREATE TABLE IF NOT EXISTS ended_ids (kind TEXT NOT NULL CHECK (kind IN ('device', 'player', 'passkey')), id TEXT NOT NULL, ended INTEGER NOT NULL,
    PRIMARY KEY (kind, id));
  CREATE UNIQUE INDEX IF NOT EXISTS idx_seats_table_player ON seats(table_id, player_id) WHERE player_id IS NOT NULL;
  CREATE INDEX IF NOT EXISTS idx_seats_player ON seats(player_id) WHERE player_id IS NOT NULL;
`;

/** The queries, on the catalogue's own `Db`. */
export function playersOn(db: Db) {
  const { one, all, run } = db;
  const seatOf = (playerId: string, tableId: string) => one<{ seat: string; nickname: string }>('SELECT seat, nickname FROM seats WHERE table_id = ? AND player_id = ?', tableId, playerId);
  const hasEnded = (kind: EndedKind, id: string) => !!one('SELECT 1 AS n FROM ended_ids WHERE kind = ? AND id = ?', kind, id);
  const noteEnded = (kind: EndedKind, id: string, now: number) => run('INSERT OR IGNORE INTO ended_ids (kind, id, ended) VALUES (?, ?, ?)', kind, id, now);
  /** False when the call came after this browser or player was ended. */
  const greet = (playerId: string, { deviceId, testerId = null }: Browser): boolean => {
    if (hasEnded('player', playerId) || hasEnded('device', deviceId)) return false;
    run('INSERT INTO player_browsers (device_id, player_id, tester_id) VALUES (?, ?, ?) ON CONFLICT (device_id) DO UPDATE SET tester_id = COALESCE(excluded.tester_id, tester_id)', deviceId, playerId, testerId);
    return true;
  };
  /** Ends the tokens and alerts these rows stand for. The rows stay until the room has closed their connections. */
  const endWhere = (where: string, now: number, ...args: Arg[]) => {
    run(`DELETE FROM push_subscriptions WHERE EXISTS (SELECT 1 FROM seat_devices d WHERE d.table_id = push_subscriptions.table_id AND d.seat = push_subscriptions.seat
      AND d.device_id = push_subscriptions.device_id AND d.rowid IN (SELECT rowid FROM seat_devices WHERE ended IS NULL AND ${where}))`, ...args);
    run(`UPDATE seat_devices SET ended = ? WHERE ended IS NULL AND ${where}`, now, ...args);
  };
  const giveToken = (tableId: string, seat: string, deviceId: string, token: string, now: number) => {
    // The token may be one this browser had under an earlier sign-in, which ends here with its alerts and connections.
    const hash = sha256Hex(token);
    endWhere('token_hash = ? AND device_id <> ?', now, hash, deviceId);
    run('UPDATE seat_devices SET token_hash = ? WHERE token_hash = ? AND device_id <> ?', opensNothing('revoked'), hash, deviceId);
    run('DELETE FROM seat_devices WHERE table_id = ? AND seat = ? AND device_id = ?', tableId, seat, deviceId);
    run('INSERT INTO seat_devices (token_hash, table_id, seat, device_id, created) VALUES (?, ?, ?, ?, ?)', hash, tableId, seat, deviceId, now);
    endWhere('rowid IN (SELECT rowid FROM seat_devices WHERE table_id = ? AND seat = ? AND ended IS NULL ORDER BY created DESC, rowid DESC LIMIT -1 OFFSET ?)', now, tableId, seat, MAX_BROWSERS);
  };
  /** Whose seat this token opens: the seat's own token for a guest, or one browser's for a player with an account. */
  const holder = (tableId: string, token: string): Holder | undefined =>
      token.includes(':') ? undefined
        : one<Holder>('SELECT seat, nickname, player_id AS playerId, NULL AS deviceId FROM seats WHERE table_id = ? AND token = ?', tableId, token) ??
          one<Holder>('SELECT s.seat, s.nickname, s.player_id AS playerId, d.device_id AS deviceId FROM seat_devices d JOIN seats s ON s.table_id = d.table_id AND s.seat = d.seat WHERE d.token_hash = ? AND d.table_id = ? AND d.ended IS NULL', sha256Hex(token), tableId);

  return {
    holder,
    isLinked: (tableId: string, seat: string) => !!one('SELECT 1 AS n FROM seats WHERE table_id = ? AND seat = ? AND player_id IS NOT NULL', tableId, seat),

    /** `fresh`: the seat was taken this moment, so nobody has connected at it yet. */
    claim(playerId: string, browser: Browser, { tableId, token }: Claim, now: number, fresh = false): ClaimResult {
      return db.transaction(() => {
        if (!greet(playerId, browser)) return 'ended';
        const held = holder(tableId, token);
        if (!held) return 'not-held';
        if (held.playerId !== null) {
          if (held.playerId !== playerId) return 'other-player';
          if (held.deviceId !== browser.deviceId) giveToken(tableId, held.seat, browser.deviceId, token, now);
          return 'linked';
        }
        if (seatOf(playerId, tableId)) return 'other-seat';
        run('UPDATE seats SET player_id = ?, token = ? WHERE table_id = ? AND seat = ?', playerId, opensNothing('linked'), tableId, held.seat);
        // A recovery link made before would open the player's hand to whoever has it.
        run('DELETE FROM reclaim_tokens WHERE table_id = ? AND seat = ? AND redeemed IS NULL', tableId, held.seat);
        run('UPDATE push_subscriptions SET device_id = ? WHERE table_id = ? AND seat = ?', browser.deviceId, tableId, held.seat);
        giveToken(tableId, held.seat, browser.deviceId, token, now);
        // A connection opened before says nothing of its browser, so ending one could not close it.
        if (!fresh) run('INSERT OR REPLACE INTO seat_devices (token_hash, table_id, seat, device_id, created, ended) VALUES (?, ?, ?, ?, ?, ?)', opensNothing('linked'), tableId, held.seat, EVERYONE, now, now);
        return 'linked';
      });
    },
    /** Null when the player has no seat here that a person plays. */
    open(playerId: string, browser: Browser, tableId: string, token: string, now: number) {
      return db.transaction(() => {
        const seat = greet(playerId, browser) ? seatOf(playerId, tableId) : undefined;
        const table = one<{ bots: string }>('SELECT bots FROM tables WHERE table_id = ?', tableId);
        if (!seat || !table || (JSON.parse(table.bots) as number[]).includes(Number(seat.seat.slice(1)))) return null;
        giveToken(tableId, seat.seat, browser.deviceId, token, now);
        return seat;
      });
    },
    /** Makes it a guest's seat again, held with `token` by the browser that asked, or by nobody. */
    release(playerId: string, browser: Browser | null, tableId: string, token: string, now: number) {
      return db.transaction(() => {
        const seat = !browser || greet(playerId, browser) ? seatOf(playerId, tableId) : undefined;
        if (!seat) return null;
        const table = one<{ bots: string }>('SELECT bots FROM tables WHERE table_id = ?', tableId);
        const given = !!browser && !!table && !(JSON.parse(table.bots) as number[]).includes(Number(seat.seat.slice(1)));
        run('UPDATE seats SET player_id = NULL, token = ? WHERE table_id = ? AND seat = ?', given ? token : opensNothing('revoked'), tableId, seat.seat);
        if (given) {
          run('DELETE FROM seat_devices WHERE table_id = ? AND seat = ? AND device_id = ?', tableId, seat.seat, browser.deviceId);
          run('UPDATE push_subscriptions SET device_id = NULL WHERE table_id = ? AND seat = ? AND device_id = ?', tableId, seat.seat, browser.deviceId);
        }
        endWhere('table_id = ? AND seat = ?', now, tableId, seat.seat);
        return { ...seat, given };
      });
    },
    seatsOf: (playerId: string, before: number, deviceId: string | null) =>
      all<{ n: number; table_id: string; seat: string; nickname: string; version_id: string; game_id: string; name: string; revoked: string | null; bots: string; created: number; started: number | null; last_move: number | null; ended: number | null; winners: string | null; scores: string | null; open: number }>(
        `SELECT s.rowid AS n, s.table_id, s.seat, s.nickname, t.version_id, v.game_id, v.name, v.revoked, t.bots, t.created, t.started, t.last_move, t.ended, t.winners, t.scores,
           EXISTS (SELECT 1 FROM seat_devices d WHERE d.table_id = s.table_id AND d.seat = s.seat AND d.device_id = ? AND d.ended IS NULL) AS open
         FROM seats s JOIN tables t ON t.table_id = s.table_id JOIN versions v ON v.version_id = t.version_id
         WHERE s.player_id = ? AND s.rowid < ? ORDER BY s.rowid DESC LIMIT ?`, deviceId, playerId, before, PAGE),
    greet,

    /** From here none of this browser's tokens open anything, and a late call with its id is refused. */
    endDevice: (deviceId: string, now: number) =>
      db.transaction(() => {
        noteEnded('device', deviceId, now);
        endWhere('device_id = ?', now, deviceId);
        run('DELETE FROM player_browsers WHERE device_id = ?', deviceId);
      }),
    endAllDevices: (now: number) =>
      db.transaction(() => {
        run("INSERT OR IGNORE INTO ended_ids (kind, id, ended) SELECT 'device', device_id, ? FROM (SELECT device_id FROM seat_devices WHERE device_id <> ? UNION SELECT device_id FROM player_browsers)", now, EVERYONE);
        endWhere('1 = 1', now);
        run('DELETE FROM player_browsers');
      }),
    noteEnded,
    /** Browsers whose connections the room still has to close. */
    toClose: (limit: number, deviceId: string | null = null) =>
      all<Row>('SELECT table_id, seat, device_id FROM seat_devices WHERE ended IS NOT NULL AND (?1 IS NULL OR device_id = ?1) LIMIT ?2', deviceId, limit),
    toCloseAt: (tableId: string) => all<Row>('SELECT table_id, seat, device_id FROM seat_devices WHERE ended IS NOT NULL AND table_id = ?', tableId),
    closed: ({ table_id, seat, device_id }: Row) => run('DELETE FROM seat_devices WHERE table_id = ? AND seat = ? AND device_id = ? AND ended IS NOT NULL', table_id, seat, device_id),

    /** Ends every token of a player at once. Their seats are then forgotten one by one. */
    endPlayer: (playerId: string, now: number) =>
      db.transaction(() => {
        noteEnded('player', playerId, now);
        endWhere('EXISTS (SELECT 1 FROM seats s WHERE s.table_id = seat_devices.table_id AND s.seat = seat_devices.seat AND s.player_id = ?)', now, playerId);
        run('DELETE FROM player_browsers WHERE player_id = ?', playerId);
        run('DELETE FROM blocks WHERE blocker = ?', asPlayer(playerId));
        // The block still covers the browser it was made against. The player's own number is never used again, so it goes.
        run("UPDATE blocks SET nickname = ?, blocked = 'gone:' || lower(hex(randomblob(16))) WHERE blocked = ?", FORGOTTEN, asPlayer(playerId));
      }),
    /** The player's seats after row `after`, so that one table that fails doesn't hold up the rest. */
    seatsToForget: (playerId: string, after: number, limit: number) =>
      all<{ n: number; table_id: string; seat: string }>('SELECT rowid AS n, table_id, seat FROM seats WHERE player_id = ? AND rowid > ? ORDER BY rowid LIMIT ?', playerId, after, limit),
    /** The last step: nothing says any more whose seat it was. */
    unlinkForgotten: (tableId: string, seat: string) =>
      db.transaction(() => {
        run('DELETE FROM seat_devices WHERE table_id = ? AND seat = ?', tableId, seat);
        run("UPDATE seats SET player_id = NULL, token = CASE WHEN token LIKE 'linked:%' THEN ? ELSE token END WHERE table_id = ? AND seat = ?", opensNothing('revoked'), tableId, seat);
      }),
    endedIds: (kind: EndedKind, after: string) => all<{ id: string }>('SELECT id FROM ended_ids WHERE kind = ? AND id > ? ORDER BY id LIMIT ?', kind, after, PAGE).map((r) => r.id),
    linkedPlayers: (after: string) => all<{ id: string }>('SELECT DISTINCT player_id AS id FROM seats WHERE player_id > ? ORDER BY player_id LIMIT ?', after, PAGE).map((r) => r.id),

    /** Everyone a browser's blocks are kept for: itself, and the player signed in there. */
    identities: (testerId: string): string[] =>
      [testerId, ...all<{ player_id: string }>('SELECT DISTINCT player_id FROM player_browsers WHERE tester_id = ?', testerId).map((r) => asPlayer(r.player_id))],
    /** Who a block at this seat is by or about. The browser is kept too, so that signing out is no way round a block. */
    blockIdentity(tableId: string, seat: string): { id: string; browser: string | null } | null {
      const s = one<{ player_id: string | null; tester_id: string | null }>('SELECT player_id, tester_id FROM seats WHERE table_id = ? AND seat = ?', tableId, seat);
      const id = s?.player_id ? asPlayer(s.player_id) : s?.tester_id;
      return s && id ? { id, browser: s.tester_id } : null;
    },
  };
}

export type PlayersCtx = { catalog: Catalog; room(tableId: string, op: string, body?: unknown): Promise<{ status: number; body: any }> };
export type Finished = { /** False: call again. Something is left, or a table did not answer. */ finished: boolean };

const newToken = () => [...crypto.getRandomValues(new Uint8Array(32))].map((b) => b.toString(16).padStart(2, '0')).join('');
const ID = /^[\w-]{16,128}$/;
const checked = (what: string, id: unknown): string => {
  if (typeof id !== 'string' || !ID.test(id)) throw new Error(`That is not a ${what} id.`);
  return id;
};
const browserOf = (deviceId: string, testerId?: string | null): Browser => ({ deviceId: checked('browser', deviceId), testerId: readTesterId(testerId) });

/** The calls a platform with accounts makes. Each is safe to repeat. A call throws when the host can't say, and then nothing is promised. */
export function playerCalls({ catalog, room }: PlayersCtx) {
  const { players } = catalog;
  /** False when the table is gone. The room knows first when a bot takes a seat. */
  const settle = async (tableId: string): Promise<boolean> => {
    if (!catalog.table(tableId)) return false;
    const r = await room(tableId, 'bots');
    if (r.status === 404) return false;
    if (r.status !== 200 || !Array.isArray(r.body?.bots)) throw new Error('The table could not confirm its seats.');
    catalog.seatsToBots(tableId, r.body.bots);
    return true;
  };
  const close = async (rows: Row[]): Promise<boolean> => {
    let done = true;
    for (const row of rows) {
      try {
        const r = await room(row.table_id, 'disconnect', { seat: row.seat, device: row.device_id });
        if (r.status !== 200 && r.status !== 404) throw new Error(`the room answered ${r.status}`);
        players.closed(row);
      } catch (e) {
        done = false;
        log('browser-not-closed', { table: row.table_id, ...fault(e) });
      }
    }
    return done;
  };
  const forgetSeat = async (tableId: string, seat: string) => {
    const table = catalog.table(tableId)!;
    if (table.ended === null && !catalog.version(table.version_id)?.revoked && (await settle(tableId)) && !(JSON.parse(catalog.table(tableId)!.bots) as number[]).includes(Number(seat.slice(1)))) {
      // The same as leaving: a bot plays on, so nobody else's game stops. 409: the game is over. 410: withdrawn. 422: its rules are broken, so nobody can move there.
      const left = await room(tableId, 'leave', { seat });
      if (left.status === 200 && left.body.released) return; // nobody has said anything there yet, and the seat is for the next player
      if (left.status === 200) catalog.seatsToBots(tableId, [seat]);
      else if (![404, 409, 410, 422].includes(left.status)) throw new Error(`the room answered ${left.status}`);
    }
    catalog.noteHidden(tableId, Date.now());
    for (const [op, body] of [['forget', { seat }], ['disconnect', { seat, reason: 'signed-out' }]] as const) {
      const r = await room(tableId, op, body);
      if (r.status !== 200 && r.status !== 404) throw new Error(`the room answered ${r.status}`);
    }
    catalog.noteHidden(tableId, Date.now());
    catalog.forgetSeat(tableId, seat);
    players.unlinkForgotten(tableId, seat);
  };

  return {
    /** Puts seats this browser holds into the player's account. */
    async claimSeats(playerId: string, deviceId: string, seats: Claim[], testerId?: string | null): Promise<{ tableId: string; result: ClaimResult }[]> {
      checked('player', playerId);
      const browser = browserOf(deviceId, testerId);
      const results: { tableId: string; result: ClaimResult }[] = [];
      for (const { tableId, token } of seats.slice(0, PAGE)) {
        const claim = { tableId: String(tableId), token: String(token) };
        results.push({ tableId: claim.tableId, result: (await settle(claim.tableId)) ? players.claim(playerId, browser, claim, Date.now()) : 'not-held' });
        await close(players.toCloseAt(claim.tableId)); // connections from before, and a browser that gave way; the sweep tries again if this fails
      }
      return results;
    },
    /** The player's tables, the newest seat first. Pass `next` back for the page after. */
    async seatsOf(playerId: string, cursor?: number | null, deviceId?: string | null, testerId?: string | null): Promise<{ seats: PlayerSeat[]; next: number | null }> {
      checked('player', playerId);
      if (deviceId && !players.greet(playerId, browserOf(deviceId, testerId))) return { seats: [], next: null };
      const rows = players.seatsOf(playerId, cursor ?? Number.MAX_SAFE_INTEGER, deviceId ?? null);
      return {
        seats: rows.map((r) => ({
          tableId: r.table_id,
          seat: r.seat,
          nickname: r.nickname,
          gameId: r.game_id,
          gameName: r.name,
          versionId: r.version_id,
          phase: r.ended !== null ? 'ended' : r.started !== null ? 'live' : 'waiting',
          bot: (JSON.parse(r.bots) as number[]).includes(Number(r.seat.slice(1))),
          withdrawn: r.revoked !== null,
          open: !!r.open,
          created: r.created,
          lastMove: r.last_move,
          ended: r.ended,
          winners: r.winners ? JSON.parse(r.winners) : null,
          score: (r.scores ? (JSON.parse(r.scores) as Record<string, number>) : {})[r.seat] ?? null,
        })),
        next: rows.length === PAGE ? rows.at(-1)!.n : null,
      };
    },
    /** A new token for this browser to a seat its player already has. Null when they have none here that a person plays. */
    async openSeat(playerId: string, deviceId: string, tableId: string, testerId?: string | null): Promise<{ seat: string; nickname: string; token: string; gameName: string | null } | null> {
      checked('player', playerId);
      const browser = browserOf(deviceId, testerId);
      if (!(await settle(tableId))) return null;
      const token = newToken();
      const seat = players.open(playerId, browser, tableId, token, Date.now());
      if (!seat) return null;
      await close(players.toCloseAt(tableId));
      return { ...seat, token, gameName: catalog.version(catalog.table(tableId)!.version_id)?.name ?? null };
    },
    /** Takes a seat out of the account. The browser that asked keeps it as a guest; with none named, nobody does. */
    async releaseSeat(playerId: string, deviceId: string | null, tableId: string, testerId?: string | null): Promise<{ seat: string; nickname: string; token: string | null } | null> {
      checked('player', playerId);
      if (!(await settle(tableId))) return null;
      const token = newToken();
      const seat = players.release(playerId, deviceId ? browserOf(deviceId, testerId) : null, tableId, token, Date.now());
      if (!seat) return null;
      await close(players.toCloseAt(tableId));
      return { seat: seat.seat, nickname: seat.nickname, token: seat.given ? token : null };
    },
    /** Ends one browser for good: its tokens and alerts at once, then its open connections. */
    async endDevice(deviceId: string): Promise<Finished> {
      players.endDevice(checked('browser', deviceId), Date.now());
      const closed = await close(players.toClose(BATCH, deviceId));
      return { finished: closed && !players.toClose(1, deviceId).length };
    },
    /** Takes a deleted account's player off every table. */
    async forgetPlayer(playerId: string): Promise<Finished> {
      players.endPlayer(checked('player', playerId), Date.now());
      let failed = false;
      let after = 0;
      let done = 0;
      while (done < BATCH) {
        const [row] = players.seatsToForget(playerId, after, 1);
        if (!row) return { finished: !failed };
        after = row.n;
        try {
          await forgetSeat(row.table_id, row.seat);
          done++;
        } catch (e) {
          failed = true;
          log('player-not-forgotten', { table: row.table_id, ...fault(e) });
        }
      }
      return { finished: !failed && !players.seatsToForget(playerId, 0, 1).length };
    },
    /** Remembers a removed passkey, by the hash of its id, for a restore of the platform's own database. */
    async endPasskey(id: string): Promise<Finished> {
      players.noteEnded('passkey', checked('passkey', id), Date.now());
      return { finished: true };
    },
    // Only after a restore (docs/runbook.md). Pass the last id back for the next page; an empty one is the end.
    async endedIds(kind: EndedKind, after = ''): Promise<string[]> {
      return players.endedIds(kind, after);
    },
    async linkedPlayers(after = ''): Promise<string[]> {
      return players.linkedPlayers(after);
    },
    async endAllDevices(): Promise<Finished> {
      players.endAllDevices(Date.now());
      const closed = await close(players.toClose(BATCH));
      return { finished: closed && !players.toClose(1).length };
    },
  };
}

export type PlayerCalls = ReturnType<typeof playerCalls>;
export const PLAYER_CALLS = ['claimSeats', 'seatsOf', 'openSeat', 'releaseSeat', 'endDevice', 'forgetPlayer', 'endPasskey', 'endedIds', 'linkedPlayers', 'endAllDevices'] as const satisfies (keyof PlayerCalls)[];

/** Closes connections left open because their table did not answer when a browser was ended. */
export async function closeEnded(ctx: PlayersCtx): Promise<void> {
  const rows = ctx.catalog.players.toClose(BATCH);
  for (const row of rows) {
    const r = await ctx.room(row.table_id, 'disconnect', { seat: row.seat, device: row.device_id });
    if (r.status === 200 || r.status === 404) ctx.catalog.players.closed(row);
  }
}
