// The control plane's catalog: versions, the one private link per game, tables, the seats testers took, and
// revocations. Bundle bytes live in R2, not here. The SQL runs on a `Db`: node:sqlite in the Reference host
// (catalog-node.ts), a Catalog Durable Object's SQLite in the hosted host (ticket 58). Both are synchronous.
import type { Pace } from '@boardgamecommons/core';
import { countGame, moveSession, rematchSeats, type Session } from '@boardgamecommons/core/room';
import { fault, log, type Counter, type Counts } from './log.ts';
import { FEWEST_SHOWN, PLAYING_MS, WAITS_FOR_MS, type ReleasedSeat } from './quick-match.ts';
import { PLAYERS_SCHEMA, asPlayer, opensNothing, playersOn } from './players.ts';

export type Arg = string | number | null;
/** The synchronous SQL a catalogue needs. */
export type Db = {
  exec(sql: string): void;
  one<T>(sql: string, ...args: Arg[]): T | undefined;
  all<T>(sql: string, ...args: Arg[]): T[];
  /** `changes` counts the table rows the statement wrote, never its index entries. */
  run(sql: string, ...args: Arg[]): { changes: number };
  /** Runs `fn` atomically: all of its writes or none. */
  transaction<T>(fn: () => T): T;
};

/** `unlisted` is a rematch of a public table: private to its players, who may be strangers to the creator, so it is never
 * listed and never shows the creator's link token. */
export type TableVisibility = 'private' | 'public' | 'unlisted';
/** Our own games and the names they may be listed under. Only a game no Designer owns gets this without the host admin. */
const FIRST_PARTY_LISTED: Record<string, string> = { hearts: 'Hearts', hex: 'Hex', terraces: 'Terraces' };
/** A public table nobody has filled in this long is no longer offered to strangers. */
const PUBLIC_TABLE_MAX_AGE_MS = 24 * 60 * 60 * 1000;

export type Version = { version_id: string; game_id: string; semver: string; name: string; digest: string; ui: string | null; min_seats: number; max_seats: number; ai: string | null; host_protocol: number; bot_difficulty: number; /** The declared `Game.options` (JSON), or null for none. */ options: string | null; revoked: string | null; created: number;
  /** Unfinished tables deleted since (retention.ts), so the results still count them. */ lapsed: number };
export type Table = { table_id: string; version_id: string; link_token: string; seats: number; bots: string; bot_difficulty: string | null; /** Every option's value (JSON), or null when the version declares none. */ options: string | null; turn_seconds: number | null; visibility: TableVisibility; created: number;
  /** `started` is null while a table waits for its players.
   * Playtest results (R-6, ADR 0003): the room reports each commit; `ended`, `winners` (JSON), and optional `scores` (JSON) once it has an outcome. */
  moves: number; last_move: number | null; started: number | null; ended: number | null; winners: string | null; scores: string | null;
  /** Server-linked successor table once a seated player starts a rematch. */
  rematch_table_id: string | null;
  /** On a rematch: each seat kept for a player of the last table, with the seat they had there (JSON). */
  held: string | null;
  /** On a rematch: the score its seats began with (JSON, `Session`). */
  session: string | null;
  /** Set at a table made by "Play with people". */
  pace: Pace | null;
  /** How many players had the table on show at its last move. */
  here: number | null };
export type OpenPublicTableRow = Table & { game_id: string; game_name: string };
export type IssueReport = { id: number; table_id: string; seat: string; category: string; note: string; seq: number; submitted: number };
/** A reported chat message with the ones before it, copied by the host from the room. Only the host admin reads these: the creator of a
 * game has no business with its players' chat. */
export type MessageReport = { id: number; table_id: string; seat: string; reported_seat: string; message_id: string; /** `ChatMessage[]` (JSON), the reported one last. */ messages: string; /** The board position when it was sent in. */ seq: number; submitted: number; /** 1 when the reported message is a voice note whose recording is kept with it. */ recorded: number };
export type PushSubscriptionRow = { table_id: string; seat: string; endpoint: string; p256dh: string; auth: string; warn_low_time: number; updated: number };

const COUNTER_DAYS = 30;
const dayOf = (ms: number) => new Date(ms).toISOString().slice(0, 10);
const RECLAIM_ATTEMPT_WINDOW_MS = 15 * 60 * 1000;

/** A table with one human or none starts as it is made. With more it waits for them, as the room does. */
const startedAtOnce = (t: { seats: number; bots: string }, now: number) => (t.seats - (JSON.parse(t.bots) as number[]).length >= 2 ? null : now);

/** The games finished up to and with this table, and who has won them. Null at a first table still in play. */
export function scoreAt(t: Table): Session | null {
  const before: Session | null = t.session ? JSON.parse(t.session) : null;
  return t.ended === null ? before : countGame(before, JSON.parse(t.winners ?? '[]'));
}

/** A block names the player with an account, or a guest's browser. Someone blocked while signed in stays blocked in that browser. */
const THEY_ARE = (who: 'blocker' | 'blocked') => `(b.${who} = s.tester_id OR b.${who} = 'player:' || s.player_id${who === 'blocked' ? ' OR b.blocked_browser = s.tester_id' : ''})`;

/** What a seat is called once its player's name is gone. */
export const seatLabel = (seat: string) => `Seat ${Number(seat.slice(1)) + 1}`;

/** What a table is due to lose. A finished one drops its chat and its names once each. */
export type Due = { unfinished: boolean; chat: boolean; names: boolean; hidden: boolean; /** Recordings sent up to this moment go; null when none are due. */ recordings: number | null; forgets: number };
export type TableCutoffs = { chat: number; names: number; unfinishedTables: number; removedChat: number; recordings: number; recordingsInPlay: number };

/** The catalogue's queries on any `Db`, creating and migrating its tables first. */
export function catalogOn(db: Db) {
  db.exec(`
    CREATE TABLE IF NOT EXISTS versions (version_id TEXT PRIMARY KEY, game_id TEXT NOT NULL, semver TEXT NOT NULL, name TEXT NOT NULL,
      digest TEXT NOT NULL, ui TEXT, min_seats INTEGER NOT NULL, max_seats INTEGER NOT NULL, revoked TEXT, created INTEGER NOT NULL, UNIQUE (game_id, semver));
    CREATE TABLE IF NOT EXISTS games (game_id TEXT PRIMARY KEY, link_token TEXT NOT NULL UNIQUE, latest TEXT NOT NULL);
    CREATE TABLE IF NOT EXISTS tables (table_id TEXT PRIMARY KEY, version_id TEXT NOT NULL, link_token TEXT NOT NULL, seats INTEGER NOT NULL,
      bots TEXT NOT NULL, bot_difficulty TEXT, turn_seconds INTEGER, created INTEGER NOT NULL);
    CREATE TABLE IF NOT EXISTS seats (token TEXT PRIMARY KEY, table_id TEXT NOT NULL, seat TEXT NOT NULL, nickname TEXT NOT NULL, link_token TEXT NOT NULL,
      joined INTEGER NOT NULL, tester_id TEXT, UNIQUE (table_id, seat));
    CREATE TABLE IF NOT EXISTS designers (designer_id TEXT PRIMARY KEY, name TEXT NOT NULL, token_hash TEXT NOT NULL UNIQUE, created INTEGER NOT NULL,
      withdrawn INTEGER);
    CREATE TABLE IF NOT EXISTS settings (k TEXT PRIMARY KEY, v TEXT NOT NULL);
    CREATE TABLE IF NOT EXISTS feedback (table_id TEXT NOT NULL, seat TEXT NOT NULL, rating INTEGER NOT NULL, comment TEXT, submitted INTEGER NOT NULL,
      PRIMARY KEY (table_id, seat));
    CREATE TABLE IF NOT EXISTS waitlist (id INTEGER PRIMARY KEY AUTOINCREMENT, contact TEXT NOT NULL, tier TEXT NOT NULL, created INTEGER NOT NULL);
    CREATE TABLE IF NOT EXISTS reclaim_tokens (token_hash TEXT PRIMARY KEY, code_hash TEXT NOT NULL, table_id TEXT NOT NULL, seat TEXT NOT NULL,
      expires INTEGER NOT NULL, redeemed INTEGER);
    CREATE TABLE IF NOT EXISTS reclaim_attempts (table_id TEXT NOT NULL, attempted INTEGER NOT NULL);
    CREATE TABLE IF NOT EXISTS issue_reports (id INTEGER PRIMARY KEY AUTOINCREMENT, table_id TEXT NOT NULL, seat TEXT NOT NULL,
      category TEXT NOT NULL, note TEXT NOT NULL, seq INTEGER NOT NULL, submitted INTEGER NOT NULL);
    CREATE TABLE IF NOT EXISTS push_subscriptions (table_id TEXT NOT NULL, seat TEXT NOT NULL, endpoint TEXT NOT NULL,
      p256dh TEXT NOT NULL, auth TEXT NOT NULL, warn_low_time INTEGER NOT NULL DEFAULT 1, updated INTEGER NOT NULL,
      PRIMARY KEY (table_id, seat, endpoint));
    CREATE TABLE IF NOT EXISTS blocks (block_id TEXT PRIMARY KEY, blocker TEXT NOT NULL, blocked TEXT NOT NULL, nickname TEXT NOT NULL,
      created INTEGER NOT NULL, UNIQUE (blocker, blocked));
    CREATE TABLE IF NOT EXISTS message_reports (id INTEGER PRIMARY KEY AUTOINCREMENT, table_id TEXT NOT NULL, seat TEXT NOT NULL, reported_seat TEXT NOT NULL,
      message_id TEXT NOT NULL, messages TEXT NOT NULL, seq INTEGER NOT NULL, submitted INTEGER NOT NULL, recording TEXT, UNIQUE (table_id, seat, message_id));
    CREATE TABLE IF NOT EXISTS counters (day TEXT NOT NULL, name TEXT NOT NULL, n INTEGER NOT NULL, PRIMARY KEY (day, name));
    CREATE TABLE IF NOT EXISTS visits (k TEXT PRIMARY KEY, n INTEGER NOT NULL, resets INTEGER NOT NULL);
    CREATE INDEX IF NOT EXISTS idx_visits_resets ON visits(resets);
    CREATE INDEX IF NOT EXISTS idx_versions_game_created ON versions(game_id, created);
    CREATE INDEX IF NOT EXISTS idx_tables_version_created ON tables(version_id, created);
    CREATE INDEX IF NOT EXISTS idx_tables_created ON tables(created);
    CREATE INDEX IF NOT EXISTS idx_seats_link_token ON seats(link_token);
    CREATE INDEX IF NOT EXISTS idx_reclaim_attempts_table_attempted ON reclaim_attempts(table_id, attempted);
    CREATE INDEX IF NOT EXISTS idx_issue_reports_table_seat_submitted ON issue_reports(table_id, seat, submitted);
    CREATE INDEX IF NOT EXISTS idx_push_subscriptions_table_seat ON push_subscriptions(table_id, seat);
    CREATE INDEX IF NOT EXISTS idx_push_subscriptions_endpoint ON push_subscriptions(endpoint);
    CREATE INDEX IF NOT EXISTS idx_blocks_blocked ON blocks(blocked);
    CREATE INDEX IF NOT EXISTS idx_waitlist_created ON waitlist(created);
  `);
  if (!db.all<{ name: string }>('PRAGMA table_info(versions)').some((c) => c.name === 'ai'))
    db.exec('ALTER TABLE versions ADD COLUMN ai TEXT;');
  // PRD R-6 added playtest results to tables.
  if (!db.all<{ name: string }>('PRAGMA table_info(tables)').some((c) => c.name === 'moves'))
    db.exec('ALTER TABLE tables ADD COLUMN moves INTEGER NOT NULL DEFAULT 0; ALTER TABLE tables ADD COLUMN last_move INTEGER; ALTER TABLE tables ADD COLUMN ended INTEGER; ALTER TABLE tables ADD COLUMN winners TEXT;');
  // Ticket 63: on the hosted host the first publish of a game id binds it to that Designer.
  if (!db.all<{ name: string }>('PRAGMA table_info(games)').some((c) => c.name === 'owner'))
    db.exec('ALTER TABLE games ADD COLUMN owner TEXT;');
  // Ticket 66: the Host protocol each version declares, so a host can tell which ones its live bundles need.
  if (!db.all<{ name: string }>('PRAGMA table_info(versions)').some((c) => c.name === 'host_protocol'))
    db.exec('ALTER TABLE versions ADD COLUMN host_protocol INTEGER NOT NULL DEFAULT 1;');
  if (!db.all<{ name: string }>('PRAGMA table_info(versions)').some((c) => c.name === 'bot_difficulty'))
    db.exec('ALTER TABLE versions ADD COLUMN bot_difficulty INTEGER NOT NULL DEFAULT 0;');
  // Distinct tester accounting (R-4): store stable client tester_id on seats so rematches do not consume extra slots.
  if (!db.all<{ name: string }>('PRAGMA table_info(seats)').some((c) => c.name === 'tester_id'))
    db.exec('ALTER TABLE seats ADD COLUMN tester_id TEXT;');
  if (!db.all<{ name: string }>('PRAGMA table_info(tables)').some((c) => c.name === 'rematch_table_id'))
    db.exec('ALTER TABLE tables ADD COLUMN rematch_table_id TEXT;');
  if (!db.all<{ name: string }>('PRAGMA table_info(tables)').some((c) => c.name === 'started')) {
    // Every table made before tables could wait had started as it was made.
    db.exec('ALTER TABLE tables ADD COLUMN started INTEGER; UPDATE tables SET started = created;');
  }
  if (!db.all<{ name: string }>('PRAGMA table_info(tables)').some((c) => c.name === 'scores'))
    db.exec('ALTER TABLE tables ADD COLUMN scores TEXT;');
  // The public directory lists a game only under the exact name it was cleared with: a rename takes it off the list.
  if (!db.all<{ name: string }>('PRAGMA table_info(games)').some((c) => c.name === 'listed_name')) {
    db.exec('ALTER TABLE games ADD COLUMN listed_name TEXT;');
    for (const [id, name] of Object.entries(FIRST_PARTY_LISTED)) db.run('UPDATE games SET listed_name = ? WHERE game_id = ? AND owner IS NULL', name, id);
  }
  if (!db.all<{ name: string }>('PRAGMA table_info(tables)').some((c) => c.name === 'visibility'))
    db.exec("ALTER TABLE tables ADD COLUMN visibility TEXT NOT NULL DEFAULT 'private';");
  db.exec('CREATE INDEX IF NOT EXISTS idx_tables_visibility_ended_created ON tables(visibility, ended, created);');
  if (!db.all<{ name: string }>('PRAGMA table_info(tables)').some((c) => c.name === 'bot_difficulty'))
    db.exec('ALTER TABLE tables ADD COLUMN bot_difficulty TEXT;');
  // Issue 116: what a version lets a table choose, and what each table chose. Older rows have none.
  for (const name of ['versions', 'tables'])
    if (!db.all<{ name: string }>(`PRAGMA table_info(${name})`).some((c) => c.name === 'options')) db.exec(`ALTER TABLE ${name} ADD COLUMN options TEXT;`);
  // Issue 95: when a finished table's chat and names were cleared, and how many unfinished tables a version has lost.
  // `hidden_from` is when the oldest chat a player took back was hidden; `forgets` tells a sweep that more came while it was busy.
  // `recordings_from` is when the oldest voice note whose recording the room may still have was sent (issue 178).
  for (const column of ['chat_cleared INTEGER', 'names_cleared INTEGER', 'hidden_from INTEGER', 'recordings_from INTEGER', 'forgets INTEGER NOT NULL DEFAULT 0'])
    if (!db.all<{ name: string }>('PRAGMA table_info(tables)').some((c) => c.name === column.split(' ')[0])) db.exec(`ALTER TABLE tables ADD COLUMN ${column};`);
  if (!db.all<{ name: string }>('PRAGMA table_info(versions)').some((c) => c.name === 'lapsed'))
    db.exec('ALTER TABLE versions ADD COLUMN lapsed INTEGER NOT NULL DEFAULT 0;');
  // Issue 120: whose seat each one is in a rematch, and the games they have won since the first table.
  for (const name of ['held', 'session'])
    if (!db.all<{ name: string }>('PRAGMA table_info(tables)').some((c) => c.name === name)) db.exec(`ALTER TABLE tables ADD COLUMN ${name} TEXT;`);
  // Issue 109: the player whose account a seat belongs to, and the browser an alert or a block came from.
  for (const [name, column] of [['seats', 'player_id'], ['push_subscriptions', 'device_id'], ['blocks', 'blocked_browser']])
    if (!db.all<{ name: string }>(`PRAGMA table_info(${name})`).some((c) => c.name === column)) db.exec(`ALTER TABLE ${name} ADD COLUMN ${column} TEXT;`);
  // Issue 117: tables made for whoever arrives next, and how many players were looking at the last move.
  for (const column of ['pace TEXT', 'here INTEGER'])
    if (!db.all<{ name: string }>('PRAGMA table_info(tables)').some((c) => c.name === column.split(' ')[0])) db.exec(`ALTER TABLE tables ADD COLUMN ${column};`);
  // Issue 178: a reported voice note's recording, as base64, with its type before it.
  if (!db.all<{ name: string }>('PRAGMA table_info(message_reports)').some((c) => c.name === 'recording')) db.exec('ALTER TABLE message_reports ADD COLUMN recording TEXT;');
  db.exec(PLAYERS_SCHEMA);
  db.exec('CREATE INDEX IF NOT EXISTS idx_tables_rematch ON tables(rematch_table_id);');
  // Waitlist deduplication: normalise existing contacts to lowercase, drop duplicates, and enforce UNIQUE(contact, tier).
  if (!db.all<{ name: string }>('PRAGMA index_list(waitlist)').some((i) => i.name === 'idx_waitlist_contact_tier')) {
    db.transaction(() => {
      db.exec(`
        DELETE FROM waitlist WHERE id NOT IN (SELECT MIN(id) FROM waitlist GROUP BY LOWER(TRIM(contact)), tier);
        UPDATE waitlist SET contact = LOWER(TRIM(contact)) WHERE contact != LOWER(TRIM(contact));
        CREATE UNIQUE INDEX IF NOT EXISTS idx_waitlist_contact_tier ON waitlist(contact, tier);
      `);
    });
  }
  const { one, all, run } = db;
  const players = playersOn(db);
  const marks = (list: string[]) => list.map(() => '?').join(', ');

  // A table that never started counts from when it was made, or when its last player sat down.
  const UNFINISHED = '(ended IS NULL AND COALESCE(last_move, started, created) <= ?1 AND NOT EXISTS (SELECT 1 FROM seats s WHERE s.table_id = tables.table_id AND s.joined > ?1))';
  const CHAT_DUE = '(ended <= ?2 AND chat_cleared IS NULL)';
  const NAMES_DUE = '(ended <= ?3 AND names_cleared IS NULL)';
  const HIDDEN_DUE = '(hidden_from <= ?4)';
  /** The latest of the two moments that apply, or null. */
  const RECORDINGS_DUE = '(CASE WHEN ended <= ?5 AND recordings_from <= ?5 THEN ?5 WHEN recordings_from <= ?6 THEN ?6 END)';

  /** Someone else has these seats now, so neither the place nor the wins of the player they were kept for go with them. */
  const passSeatsOn = (id: string, seats: string[]) => {
    const t = one<Table>('SELECT * FROM tables WHERE table_id = ?', id);
    if (!t?.held && !t?.session) return;
    const held = JSON.parse(t.held ?? '{}');
    const score: Session | null = t.session ? JSON.parse(t.session) : null;
    for (const seat of seats) {
      delete held[seat];
      delete score?.wins[seat];
    }
    run('UPDATE tables SET held = ?, session = ? WHERE table_id = ?', JSON.stringify(held), score && JSON.stringify(score), id);
  };
  /** Gives back a seat the room would not confirm, or that its player gave up, so it can be taken again. With `joined`, only if it is
   * still the seat taken at that moment. */
  const dropSeat = (tableId: string, seat: string, joined?: number) => {
    db.transaction(() => {
      if (joined !== undefined && !one('SELECT 1 AS n FROM seats WHERE table_id = ? AND seat = ? AND joined = ?', tableId, seat, joined)) return;
      run('DELETE FROM seats WHERE table_id = ? AND seat = ?', tableId, seat);
      run('DELETE FROM seat_devices WHERE table_id = ? AND seat = ?', tableId, seat);
      run('DELETE FROM reclaim_tokens WHERE table_id = ? AND seat = ? AND redeemed IS NULL', tableId, seat); // else it would open the next player's seat
      run('DELETE FROM push_subscriptions WHERE table_id = ? AND seat = ?', tableId, seat);
    });
  };
  return {
    players,
    version: (id: string) => one<Version>('SELECT * FROM versions WHERE version_id = ?', id),
    versionBySemver: (gameId: string, semver: string) => one<Version>('SELECT * FROM versions WHERE game_id = ? AND semver = ?', gameId, semver),
    game: (gameId: string) => one<{ game_id: string; link_token: string; latest: string; owner: string | null; listed_name: string | null }>('SELECT * FROM games WHERE game_id = ?', gameId),
    gameByLink: (token: string) => one<{ game_id: string; link_token: string; latest: string; listed_name: string | null }>('SELECT * FROM games WHERE link_token = ?', token),
    /** Clears a game for the public directory under this exact name; null takes it off. */
    setListedName: (gameId: string, name: string | null) => run('UPDATE games SET listed_name = ? WHERE game_id = ?', name, gameId).changes === 1,
    /** Adds a version and moves the game's link to it, creating the link on a first publish. */
    addVersion(v: Omit<Version, 'revoked' | 'created' | 'lapsed' | 'host_protocol' | 'bot_difficulty' | 'options'> & { host_protocol?: number; bot_difficulty?: number; options?: string | null }, newLinkToken: string, owner: string | null = null) {
      const listedName = owner === null ? FIRST_PARTY_LISTED[v.game_id] ?? null : null;
      db.transaction(() => {
        run('INSERT INTO versions (version_id, game_id, semver, name, digest, ui, min_seats, max_seats, ai, host_protocol, bot_difficulty, options, created) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)', v.version_id, v.game_id, v.semver, v.name, v.digest, v.ui, v.min_seats, v.max_seats, v.ai, v.host_protocol ?? 1, v.bot_difficulty ?? 0, v.options ?? null, Date.now());
        run('INSERT INTO games (game_id, link_token, latest, owner, listed_name) VALUES (?, ?, ?, ?, ?) ON CONFLICT (game_id) DO UPDATE SET latest = excluded.latest', v.game_id, newLinkToken, v.version_id, owner, listedName);
      });
    },
    /** Designers hold hand-issued publish tokens; only their SHA-256 hashes are stored (ticket 63). */
    addDesigner: (id: string, name: string, tokenHash: string) => run('INSERT INTO designers (designer_id, name, token_hash, created) VALUES (?, ?, ?, ?)', id, name, tokenHash, Date.now()),
    designerByHash: (tokenHash: string) => one<{ designer_id: string; name: string }>('SELECT designer_id, name FROM designers WHERE token_hash = ? AND withdrawn IS NULL', tokenHash),
    withdrawDesigner: (id: string) => run('UPDATE designers SET withdrawn = ? WHERE designer_id = ? AND withdrawn IS NULL', Date.now(), id).changes === 1,
    revoke: (versionId: string, reason: string) => run('UPDATE versions SET revoked = ? WHERE version_id = ? AND revoked IS NULL', reason, versionId),
    tableCount: () => one<{ n: number }>('SELECT COUNT(*) AS n FROM tables')!.n,
    tablesSince: (since: number) => one<{ n: number }>('SELECT COUNT(*) AS n FROM tables WHERE created >= ?', since)!.n,
    /** Host protocol versions that unrevoked bundles declare: a host must keep speaking every one (ticket 66). */
    liveProtocols: () => all<{ p: number }>('SELECT DISTINCT host_protocol AS p FROM versions WHERE revoked IS NULL ORDER BY p').map((r) => r.p),
    setting: (k: string) => one<{ v: string }>('SELECT v FROM settings WHERE k = ?', k)?.v,
    setSetting: (k: string, v: string) => run('INSERT INTO settings (k, v) VALUES (?, ?) ON CONFLICT (k) DO UPDATE SET v = excluded.v', k, v),
    /** Adds to today's counts (log.ts), and drops those over a month old. They say how the host is doing and hold nothing about a player. */
    count(counts: Counts, now = Date.now()) {
      try {
        for (const [name, n] of Object.entries(counts) as [Counter, number][]) run('INSERT INTO counters (day, name, n) VALUES (?, ?, ?) ON CONFLICT (day, name) DO UPDATE SET n = n + excluded.n', dayOf(now), name, n);
        run('DELETE FROM counters WHERE day <= ?', dayOf(now - COUNTER_DAYS * 86_400_000));
      } catch (e) {
        log('report-failed', { op: 'counts', ...fault(e) }); // never at the cost of the answer it counts
      }
    },
    /** By UTC day, newest first. A day on which nothing was counted is not there. */
    counters: (now = Date.now()) => all<{ day: string; name: Counter; n: number }>('SELECT day, name, n FROM counters WHERE day > ? ORDER BY day DESC, name', dayOf(now - COUNTER_DAYS * 86_400_000)),
    /** Counts one call under every key, or, when any key is at its limit, counts nothing and returns the milliseconds until
     * all of them have room (limits.ts). */
    countVisit(counts: { key: string; limit: number }[], windowMs: number, now: number): number | null {
      const rows = counts.map(({ key, limit }) => ({ key, limit, row: one<{ n: number; resets: number }>('SELECT n, resets FROM visits WHERE k = ? AND resets > ?', key, now) }));
      const waits = rows.filter(({ limit, row }) => (row?.n ?? 0) >= limit).map(({ row }) => (row ? row.resets - now : windowMs));
      if (waits.length) return Math.max(...waits);
      if (rows.some(({ row }) => !row)) run('DELETE FROM visits WHERE resets <= ?', now);
      for (const { key } of rows) run('INSERT INTO visits (k, n, resets) VALUES (?, 1, ?) ON CONFLICT (k) DO UPDATE SET n = n + 1', key, now + windowMs);
      return null;
    },
    clearVisits: () => run('DELETE FROM visits'),
    /** Atomically persists a generated VAPID keypair if none is stored yet, returning the winning pair. */
    initVapidKeys(publicKey: string, privateKeyJwk: string): { publicKey: string; privateKeyJwk: string } {
      return db.transaction(() => {
        const existingPub = one<{ v: string }>('SELECT v FROM settings WHERE k = ?', 'vapid_public_key')?.v;
        const existingPriv = one<{ v: string }>('SELECT v FROM settings WHERE k = ?', 'vapid_private_jwk')?.v;
        if (existingPub && existingPriv) return { publicKey: existingPub, privateKeyJwk: existingPriv };
        run('INSERT INTO settings (k, v) VALUES (?, ?) ON CONFLICT (k) DO UPDATE SET v = excluded.v', 'vapid_public_key', publicKey);
        run('INSERT INTO settings (k, v) VALUES (?, ?) ON CONFLICT (k) DO UPDATE SET v = excluded.v', 'vapid_private_jwk', privateKeyJwk);
        return { publicKey, privateKeyJwk };
      });
    },
    addTable: (t: Omit<Table, 'created' | 'moves' | 'last_move' | 'started' | 'ended' | 'winners' | 'scores' | 'rematch_table_id' | 'held' | 'session' | 'pace' | 'here' | 'bot_difficulty' | 'options' | 'visibility'> & { bot_difficulty?: string | null; options?: string | null; visibility?: TableVisibility; pace?: Pace }) => {
      const now = Date.now();
      return run('INSERT INTO tables (table_id, version_id, link_token, seats, bots, bot_difficulty, options, turn_seconds, visibility, pace, created, started) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)', t.table_id, t.version_id, t.link_token, t.seats, t.bots, t.bot_difficulty ?? null, t.options ?? null, t.turn_seconds, t.visibility ?? 'private', t.pace ?? null, now, startedAtOnce(t, now));
    },
    markStarted: (id: string, now = Date.now()) => run('UPDATE tables SET started = COALESCE(started, ?) WHERE table_id = ?', now, id),
    /** Takes back a table whose room could not be made, with anyone seated at it meanwhile. */
    dropTable: (id: string) =>
      db.transaction(() => {
        run('DELETE FROM seats WHERE table_id = ?', id);
        run('DELETE FROM tables WHERE table_id = ?', id);
      }),
    /** Atomically returns the existing rematch table id or creates and links one successor table copying original settings.
     * It keeps each player's seat for them; `swap` moves everyone round one. */
    claimRematch(tableId: string, candidateId: string, swap = false, beforeCreate?: () => void) {
      return db.transaction(() => {
        const current = one<Table>('SELECT * FROM tables WHERE table_id = ?', tableId);
        if (!current) return null;
        if (current.rematch_table_id) return { tableId: current.rematch_table_id, created: false as const };
        beforeCreate?.();
        const now = Date.now();
        const from = rematchSeats(Array.from({ length: current.seats }, (_, i) => `s${i}`), swap);
        const wereBots: number[] = JSON.parse(current.bots);
        const isBot = (seat: string) => wereBots.includes(Number(from[seat].slice(1)));
        const bots = JSON.stringify(Object.keys(from).filter(isBot).map((seat) => Number(seat.slice(1))));
        const held = JSON.stringify(Object.fromEntries(Object.entries(from).filter(([seat]) => !isBot(seat))));
        run('INSERT INTO tables (table_id, version_id, link_token, seats, bots, bot_difficulty, options, turn_seconds, visibility, created, started, held, session) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)',
          candidateId, current.version_id, current.link_token, current.seats, bots, current.bot_difficulty ?? null, current.options, current.turn_seconds, current.visibility === 'private' ? 'private' : 'unlisted', now, startedAtOnce(current, now),
          held, JSON.stringify(moveSession(scoreAt(current)!, from)));
        run('UPDATE tables SET rematch_table_id = ? WHERE table_id = ? AND rematch_table_id IS NULL', candidateId, tableId);
        return { tableId: candidateId, created: true as const };
      });
    },
    passSeatsOn,
    clearRematch(tableId: string, rematchTableId: string) {
      db.transaction(() => {
        run('UPDATE tables SET rematch_table_id = NULL WHERE table_id = ? AND rematch_table_id = ?', tableId, rematchTableId);
        run('DELETE FROM tables WHERE table_id = ?', rematchTableId);
      });
    },
    /** Bots play these seats from now on. The first time for a seat, its player's token and recovery links stop working;
     * the row stays, for its nickname and tester count. */
    seatsToBots(id: string, seats: string[]) {
      db.transaction(() => {
        const t = one<{ bots: string }>('SELECT bots FROM tables WHERE table_id = ?', id);
        if (!t) return;
        const bots: number[] = JSON.parse(t.bots);
        const taken = seats.filter((s) => /^s\d+$/.test(s) && !bots.includes(Number(s.slice(1))));
        if (!taken.length) return;
        run('UPDATE tables SET bots = ? WHERE table_id = ?', JSON.stringify([...bots, ...taken.map((s) => Number(s.slice(1)))]), id);
        passSeatsOn(id, taken);
        for (const seat of taken) {
          run('UPDATE seats SET token = ? WHERE table_id = ? AND seat = ?', opensNothing('revoked'), id, seat);
          run('DELETE FROM seat_devices WHERE table_id = ? AND seat = ?', id, seat);
          run('DELETE FROM reclaim_tokens WHERE table_id = ? AND seat = ? AND redeemed IS NULL', id, seat);
          run('DELETE FROM push_subscriptions WHERE table_id = ? AND seat = ?', id, seat);
        }
      });
    },
    /** A room committed: its log length now, the winners and optional scores once the match has an outcome, and how many players were looking. */
    recordMoves(id: string, moves: number, winners: string[] | null, now: number, scores?: Record<string, number> | null, here: number | null = null) {
      run('UPDATE tables SET moves = ?, last_move = ?, started = COALESCE(started, ?), ended = ?, winners = ?, scores = ?, here = ? WHERE table_id = ?', moves, now, now, winners ? now : null, winners && JSON.stringify(winners), winners && scores ? JSON.stringify(scores) : null, here, id);
      if (winners) run('DELETE FROM push_subscriptions WHERE table_id = ?', id); // no turn is left to call anyone to
    },
    /** One rating per seat per table; false when that seat already rated. */
    addFeedback: (f: { table_id: string; seat: string; rating: number; comment: string | null }) =>
      run('INSERT OR IGNORE INTO feedback (table_id, seat, rating, comment, submitted) VALUES (?, ?, ?, ?, ?)', f.table_id, f.seat, f.rating, f.comment, Date.now()).changes === 1,
    /** Mid-game (or post-game) bug report from a seated player, recording the move sequence. */
    addIssueReport: (r: { table_id: string; seat: string; category: string; note: string; seq: number; submitted?: number }) =>
      db.transaction(() => {
        const submitted = r.submitted ?? Date.now();
        run('INSERT INTO issue_reports (table_id, seat, category, note, seq, submitted) VALUES (?, ?, ?, ?, ?, ?)', r.table_id, r.seat, r.category, r.note, r.seq, submitted);
        const id = one<{ id: number }>('SELECT MAX(id) AS id FROM issue_reports WHERE table_id = ? AND seat = ? AND submitted = ?', r.table_id, r.seat, submitted)!.id;
        return { id, submitted };
      }),
    issueReportCountForSeat: (tableId: string, seat: string, since: number) =>
      one<{ n: number }>('SELECT COUNT(*) AS n FROM issue_reports WHERE table_id = ? AND seat = ? AND submitted >= ?', tableId, seat, since)!.n,
    issueReportsOn: (versionId: string) =>
      all<IssueReport>(
        'SELECT r.id, r.table_id, r.seat, r.category, r.note, r.seq, r.submitted FROM issue_reports r JOIN tables t ON t.table_id = r.table_id WHERE t.version_id = ? ORDER BY r.submitted DESC, r.id DESC', versionId),
    issueReportsForGame: (gameId: string) =>
      all<IssueReport & { version_id: string }>(
        'SELECT t.version_id, r.id, r.table_id, r.seat, r.category, r.note, r.seq, r.submitted FROM issue_reports r JOIN tables t ON t.table_id = r.table_id JOIN versions v ON v.version_id = t.version_id WHERE v.game_id = ? ORDER BY r.submitted DESC, r.id DESC', gameId),
    /** Keeps two browsers apart on public tables. `nickname` is what the blocker knew them by. Blocking someone again changes nothing. */
    block(blocker: string, blocked: string, nickname: string, id: string, blockedBrowser: string | null = null): string {
      run('INSERT OR IGNORE INTO blocks (block_id, blocker, blocked, nickname, created, blocked_browser) VALUES (?, ?, ?, ?, ?, ?)', id, blocker, blocked, nickname, Date.now(), blockedBrowser);
      return one<{ block_id: string }>('SELECT block_id FROM blocks WHERE blocker = ? AND blocked = ?', blocker, blocked)!.block_id;
    },
    unblock(testerId: string, id: string) {
      const me = players.identities(testerId);
      const b = one<{ blocked: string; blocked_browser: string | null }>(`SELECT blocked, blocked_browser FROM blocks WHERE block_id = ? AND blocker IN (${marks(me)})`, id, ...me);
      if (!b) return false;
      // The same person may have been blocked twice, once as a guest.
      const them = [b.blocked, b.blocked_browser ?? b.blocked];
      run(`DELETE FROM blocks WHERE blocker IN (${marks(me)}) AND (blocked IN (?, ?) OR blocked_browser IN (?, ?))`, ...me, ...them, ...them);
      return true;
    },
    blocksBy(testerId: string) {
      const me = players.identities(testerId);
      return all<{ block_id: string; nickname: string; created: number }>(`SELECT block_id, nickname, created FROM blocks WHERE blocker IN (${marks(me)}) ORDER BY created DESC, rowid DESC`, ...me);
    },
    /** The seats at a table whose players this browser has blocked, with each block's id. */
    blockedSeats(testerId: string, tableId: string) {
      const me = players.identities(testerId);
      return all<{ seat: string; block_id: string }>(`SELECT s.seat, b.block_id FROM seats s JOIN blocks b ON ${THEY_ARE('blocked')} WHERE b.blocker IN (${marks(me)}) AND s.table_id = ?`, ...me, tableId);
    },
    /** Who blocked whom, if this browser and a player now at the table are to be kept apart. A player who left no longer counts. */
    keptApart: (testerId: string, tableId: string): 'by-them' | 'by-me' | null => {
      const me = players.identities(testerId);
      // Someone who sits as a guest is still whoever is signed in at that browser, or a block would depend on who arrived first.
      const them = all<{ tester_id: string | null; player_id: string | null }>("SELECT tester_id, player_id FROM seats WHERE table_id = ? AND token NOT LIKE 'revoked:%'", tableId)
        .flatMap((s) => [...(s.tester_id ? players.identities(s.tester_id) : []), ...(s.player_id ? [asPlayer(s.player_id)] : [])]);
      const blocks = (by: string[], whom: string[]) =>
        !!one(`SELECT 1 AS n FROM blocks WHERE blocker IN (${marks(by)}) AND (blocked IN (${marks(whom)}) OR blocked_browser IN (${marks(whom)})) LIMIT 1`, ...by, ...whom, ...whom);
      return blocks(me, them) ? 'by-me' : blocks(them, me) ? 'by-them' : null;
    },
    /** False when this seat has already reported the message. */
    addMessageReport: (r: Omit<MessageReport, 'id' | 'submitted' | 'recorded'> & { recording?: string | null }, now = Date.now()) =>
      run('INSERT OR IGNORE INTO message_reports (table_id, seat, reported_seat, message_id, messages, seq, submitted, recording) VALUES (?, ?, ?, ?, ?, ?, ?, ?)',
        r.table_id, r.seat, r.reported_seat, r.message_id, r.messages, r.seq, now, r.recording ?? null).changes === 1,
    messageReportCountForSeat: (tableId: string, seat: string, since: number) =>
      one<{ n: number }>('SELECT COUNT(*) AS n FROM message_reports WHERE table_id = ? AND seat = ? AND submitted >= ?', tableId, seat, since)!.n,
    /** Newest first, a page at a time: `before` is the last id already seen. */
    messageReports: (before = Number.MAX_SAFE_INTEGER, limit = 100) =>
      all<MessageReport>('SELECT id, table_id, seat, reported_seat, message_id, messages, seq, submitted, recording IS NOT NULL AS recorded FROM message_reports WHERE id < ? ORDER BY id DESC LIMIT ?', before, limit),
    reportedRecording: (id: number) => one<{ recording: string | null }>('SELECT recording FROM message_reports WHERE id = ?', id)?.recording ?? null,
    versionsOf: (gameId: string) => all<Version>('SELECT * FROM versions WHERE game_id = ? ORDER BY created DESC, rowid DESC', gameId),
    tablesFor: (versionId: string) => all<Table>('SELECT * FROM tables WHERE version_id = ? ORDER BY created', versionId),
    tablesForGame: (gameId: string) =>
      all<Table>('SELECT t.* FROM tables t JOIN versions v ON v.version_id = t.version_id WHERE v.game_id = ? ORDER BY t.created', gameId),
    feedbackOn: (versionId: string) =>
      all<{ seat: string; rating: number; comment: string | null; submitted: number }>(
        'SELECT f.seat, f.rating, f.comment, f.submitted FROM feedback f JOIN tables t ON t.table_id = f.table_id WHERE t.version_id = ? ORDER BY f.submitted DESC, f.rowid DESC', versionId),
    feedbackForGame: (gameId: string) =>
      all<{ version_id: string; seat: string; rating: number; comment: string | null; submitted: number }>(
        'SELECT t.version_id, f.seat, f.rating, f.comment, f.submitted FROM feedback f JOIN tables t ON t.table_id = f.table_id JOIN versions v ON v.version_id = t.version_id WHERE v.game_id = ? ORDER BY f.submitted DESC, f.rowid DESC', gameId),
    table: (id: string) => one<Table>('SELECT * FROM tables WHERE table_id = ?', id),
    tablesOn: (versionId: string) => all<{ table_id: string }>('SELECT table_id FROM tables WHERE version_id = ?', versionId),
    seatsAt: (tableId: string) => all<{ seat: string; nickname: string }>('SELECT seat, nickname FROM seats WHERE table_id = ?', tableId),
    seatInfoBySeat: (tableId: string, seat: string) => one<{ token: string; nickname: string }>('SELECT token, nickname FROM seats WHERE table_id = ? AND seat = ?', tableId, seat),
    seatFor: (tableId: string, token: string) => players.holder(tableId, token)?.seat,
    seatInfo(tableId: string, token: string): { seat: string; nickname: string } | undefined {
      const held = players.holder(tableId, token);
      return held && { seat: held.seat, nickname: held.nickname };
    },
    testerAt: (tableId: string, seat: string) => one<{ tester_id: string | null }>('SELECT tester_id FROM seats WHERE table_id = ? AND seat = ?', tableId, seat)?.tester_id ?? null,
    /** Distinct testers on a private link: deduplicated by tester_id when present, falling back to seat token. A table whose
     * names are gone no longer says who played, so its testers no longer count. Nor do strangers at public tables, who had no invite. */
    testers: (linkToken: string) => one<{ n: number }>("SELECT COUNT(DISTINCT COALESCE(tester_id, token)) AS n FROM seats WHERE link_token = ? AND NOT EXISTS (SELECT 1 FROM tables t WHERE t.table_id = seats.table_id AND (t.names_cleared IS NOT NULL OR t.visibility <> 'private'))", linkToken)!.n,
    hasTester: (linkToken: string, testerId: string) =>
      !!one<{ n: number }>("SELECT 1 AS n FROM seats s JOIN tables t ON t.table_id = s.table_id WHERE s.link_token = ? AND s.tester_id = ? AND t.visibility = 'private' LIMIT 1", linkToken, testerId),
    addSeat(s: { token: string; table_id: string; seat: string; nickname: string; link_token: string; tester_id?: string | null; joined?: number }) {
      // A seat nobody took can still be taken once the game is over. Its name has to go too.
      run('UPDATE tables SET names_cleared = NULL WHERE table_id = ? AND names_cleared IS NOT NULL', s.table_id);
      return run('INSERT INTO seats (token, table_id, seat, nickname, link_token, joined, tester_id) VALUES (?, ?, ?, ?, ?, ?, ?)', s.token, s.table_id, s.seat, s.nickname, s.link_token, s.joined ?? Date.now(), s.tester_id ?? null);
    },
    dropSeat,
    /** Seats given up before the match, as their room reports them. A report can come twice, or late. */
    releaseSeats: (tableId: string, released: ReleasedSeat[]) => released.forEach(({ seat, joined }) => dropSeat(tableId, seat, joined)),
    /** Recent unfinished tables on a private link, newest first, for open-seat recovery lookup. A rematch of a public table is only for its players. */
    openTablesForLink: (linkToken: string) =>
      all<Table>("SELECT * FROM tables WHERE link_token = ? AND ended IS NULL AND visibility != 'unlisted' ORDER BY created DESC, rowid DESC LIMIT 20", linkToken),
    /** Recent unfinished public tables of games cleared under the name they carry, newest first. */
    openPublicTables: (gameId: string | null = null, now = Date.now()) =>
      all<OpenPublicTableRow>(
        "SELECT t.*, v.game_id, v.name AS game_name FROM tables t JOIN versions v ON v.version_id = t.version_id JOIN games g ON g.game_id = v.game_id WHERE t.visibility = 'public' AND t.ended IS NULL AND t.created > ? AND v.revoked IS NULL AND g.listed_name = v.name AND (? IS NULL OR v.game_id = ?) ORDER BY t.created DESC, t.rowid DESC LIMIT 100",
        now - PUBLIC_TABLE_MAX_AGE_MS, gameId, gameId,
      ),
    /** Public tables of a cleared game that still wait for players at this pace, the oldest first. */
    waitingTables: (gameId: string, pace: Pace, now = Date.now()) =>
      all<Table>(
        `SELECT t.* FROM tables t JOIN versions v ON v.version_id = t.version_id JOIN games g ON g.game_id = v.game_id
          WHERE v.game_id = ? AND t.visibility = 'public' AND t.started IS NULL AND t.ended IS NULL AND t.created > ? AND v.revoked IS NULL AND g.listed_name = v.name
          AND t.pace = ? ORDER BY t.created, t.rowid`,
        gameId, now - WAITS_FOR_MS[pace], pace),
    /** Matches at this pace that have started with this player seated as a guest, the newest first. */
    startedWith(testerId: string, gameId: string, pace: Pace, now = Date.now()) {
      return all<Table>(
        `SELECT t.* FROM seats s JOIN tables t ON t.table_id = s.table_id JOIN versions v ON v.version_id = t.version_id
          WHERE s.tester_id = ? AND s.player_id IS NULL AND s.token NOT LIKE 'revoked:%' AND v.game_id = ? AND v.revoked IS NULL AND t.visibility = 'public' AND t.pace = ?
          AND t.started IS NOT NULL AND t.ended IS NULL AND s.joined > ? ORDER BY s.joined DESC, s.rowid DESC LIMIT 3`,
        testerId, gameId, pace, now - WAITS_FOR_MS[pace]);
    },
    /** Tables that still wait for players, where this player sits. */
    waitsAt(testerId: string) {
      const me = players.identities(testerId);
      return all<Table>(
        `SELECT DISTINCT t.* FROM tables t JOIN seats s ON s.table_id = t.table_id WHERE t.pace IS NOT NULL AND t.started IS NULL AND t.ended IS NULL
          AND (s.tester_id IN (${marks(me)}) OR 'player:' || s.player_id IN (${marks(me)}))`, ...me, ...me);
    },
    /** The seat this player has, or had until a bot took it, at a table. */
    seatOf(testerId: string, tableId: string) {
      const me = players.identities(testerId);
      return one<{ seat: string; token: string; nickname: string; player_id: string | null; joined: number }>(
        `SELECT seat, token, nickname, player_id, joined FROM seats WHERE table_id = ? AND (tester_id IN (${marks(me)}) OR 'player:' || player_id IN (${marks(me)})) LIMIT 1`, tableId, ...me, ...me);
    },
    seatsWithAlerts: (tableId: string) => all<{ seat: string }>('SELECT DISTINCT seat FROM push_subscriptions WHERE table_id = ?', tableId).map((r) => r.seat),
    /** People at public tables of this game with a move in the last few minutes, or null when they are too few to say. */
    playingNow(gameId: string, now = Date.now()): number | null {
      const { n } = one<{ n: number | null }>(
        "SELECT SUM(t.here) AS n FROM tables t JOIN versions v ON v.version_id = t.version_id WHERE v.game_id = ? AND t.visibility = 'public' AND t.started IS NOT NULL AND t.ended IS NULL AND t.last_move > ? AND v.revoked IS NULL",
        gameId, now - PLAYING_MS)!;
      return n !== null && n >= FEWEST_SHOWN ? n : null;
    },
    /** Waitlist interest capture (E-4 / E-5): stores only the address, lower-cased, and the tier, once each. The answer
     * never says whether an address was already there. */
    addWaitlist(
      w: { contact: string; tier: 'creator_pro' | 'host_pass'; now?: number },
      limits: { maxRows: number; rateLimit: number; windowMs: number },
    ): 'added' | 'full' | 'rate_limited' {
      const now = w.now ?? Date.now();
      return db.transaction(() => {
        if (one<{ n: number }>('SELECT COUNT(*) AS n FROM waitlist')!.n >= limits.maxRows) return 'full';
        if (one<{ n: number }>('SELECT COUNT(*) AS n FROM waitlist WHERE created >= ?', now - limits.windowMs)!.n >= limits.rateLimit) return 'rate_limited';
        run('INSERT OR IGNORE INTO waitlist (contact, tier, created) VALUES (?, ?, ?)', w.contact.trim().toLowerCase(), w.tier, now);
        return 'added';
      });
    },
    waitlistCount: () => one<{ n: number }>('SELECT COUNT(*) AS n FROM waitlist')!.n,
    waitlistEntries: () => all<{ contact: string; tier: string; created: number }>('SELECT contact, tier, created FROM waitlist ORDER BY created DESC, id DESC'),
    /** Makes a seat's one recovery link. With `newSeatToken`, the seat's present token stops working in the same step. */
    addReclaimToken(r: { token_hash: string; code_hash: string; table_id: string; seat: string; expires: number; now?: number }, newSeatToken?: string) {
      const now = r.now ?? Date.now();
      db.transaction(() => {
        if (newSeatToken) run('UPDATE seats SET token = ? WHERE table_id = ? AND seat = ?', newSeatToken, r.table_id, r.seat);
        run('DELETE FROM reclaim_tokens WHERE expires <= ?', now);
        run('DELETE FROM reclaim_attempts WHERE attempted < ?', now - RECLAIM_ATTEMPT_WINDOW_MS);
        run('DELETE FROM reclaim_tokens WHERE table_id = ? AND seat = ? AND redeemed IS NULL', r.table_id, r.seat);
        run('INSERT INTO reclaim_tokens (token_hash, code_hash, table_id, seat, expires, redeemed) VALUES (?, ?, ?, ?, ?, NULL)',
          r.token_hash, r.code_hash, r.table_id, r.seat, r.expires);
      });
    },
    reclaimAttemptCount: (tableId: string, since: number) =>
      one<{ n: number }>('SELECT COUNT(*) AS n FROM reclaim_attempts WHERE table_id = ? AND attempted >= ?', tableId, since)!.n,
    recordReclaimAttempt(tableId: string, now = Date.now(), windowMs = RECLAIM_ATTEMPT_WINDOW_MS) {
      db.transaction(() => {
        run('DELETE FROM reclaim_attempts WHERE attempted < ?', now - windowMs);
        run('INSERT INTO reclaim_attempts (table_id, attempted) VALUES (?, ?)', tableId, now);
      });
    },
    redeemReclaimToken(tableId: string, hash: string, kind: 'token' | 'code', now: number, newSeatToken: string, testerId?: string | null) {
      return db.transaction(() => {
        const col = kind === 'token' ? 'token_hash' : 'code_hash';
        const row = one<{ token_hash: string; seat: string }>(
          `SELECT token_hash, seat FROM reclaim_tokens WHERE table_id = ? AND ${col} = ? AND redeemed IS NULL AND expires > ?`,
          tableId, hash, now,
        );
        if (!row) return null;
        const tableRow = one<{ bots: string; names_cleared: number | null }>('SELECT bots, names_cleared FROM tables WHERE table_id = ?', tableId);
        if (!tableRow) return null;
        const bots: number[] = JSON.parse(tableRow.bots);
        const seatIndex = /^s(\d+)$/.exec(row.seat)?.[1];
        if (seatIndex !== undefined && bots.includes(Number(seatIndex))) return null;
        if (players.isLinked(tableId, row.seat)) return null; // its account opens it, and nothing else
        if (run('UPDATE reclaim_tokens SET redeemed = ? WHERE token_hash = ? AND redeemed IS NULL', now, row.token_hash).changes !== 1) return null;
        run('DELETE FROM reclaim_tokens WHERE table_id = ? AND seat = ? AND redeemed IS NULL', tableId, row.seat);
        if (run('UPDATE seats SET token = ?, tester_id = COALESCE(?, tester_id) WHERE table_id = ? AND seat = ?', newSeatToken, tableRow.names_cleared === null ? testerId ?? null : null, tableId, row.seat).changes !== 1) return null;
        const seatRow = one<{ nickname: string }>('SELECT nickname FROM seats WHERE table_id = ? AND seat = ?', tableId, row.seat);
        if (!seatRow) return null;
        return { seat: row.seat, nickname: seatRow.nickname, token: newSeatToken };
      });
    },
    /** Saves or updates a push subscription for a seat, refusing new endpoints once a guest's seat, or one browser of an account, holds `maxPerBrowser`. */
    upsertPushSubscription(
      s: { table_id: string; seat: string; endpoint: string; p256dh: string; auth: string; warn_low_time?: boolean; now?: number; device_id?: string | null },
      maxPerBrowser = 5,
    ): boolean {
      return db.transaction(() => {
        const existing = one<{ n: number }>(
          'SELECT 1 AS n FROM push_subscriptions WHERE table_id = ? AND seat = ? AND endpoint = ?',
          s.table_id, s.seat, s.endpoint,
        );
        if (!existing) {
          const count = one<{ n: number }>(
            'SELECT COUNT(*) AS n FROM push_subscriptions WHERE table_id = ? AND seat = ? AND device_id IS ?',
            s.table_id, s.seat, s.device_id ?? null,
          )!.n;
          if (count >= maxPerBrowser) return false;
        }
        run(
          'INSERT INTO push_subscriptions (table_id, seat, endpoint, p256dh, auth, warn_low_time, updated, device_id) VALUES (?, ?, ?, ?, ?, ?, ?, ?) ON CONFLICT (table_id, seat, endpoint) DO UPDATE SET p256dh = excluded.p256dh, auth = excluded.auth, warn_low_time = excluded.warn_low_time, updated = excluded.updated, device_id = excluded.device_id',
          s.table_id, s.seat, s.endpoint, s.p256dh, s.auth, s.warn_low_time === false ? 0 : 1, s.now ?? Date.now(), s.device_id ?? null,
        );
        return true;
      });
    },
    /** Without an endpoint, every alert of the guest's seat, or of this one browser of an account. */
    deletePushSubscription: (tableId: string, seat: string, endpoint?: string, deviceId: string | null = null) =>
      endpoint
        ? run('DELETE FROM push_subscriptions WHERE table_id = ? AND seat = ? AND endpoint = ?', tableId, seat, endpoint).changes
        : run('DELETE FROM push_subscriptions WHERE table_id = ? AND seat = ? AND device_id IS ?', tableId, seat, deviceId).changes,
    deletePushSubscriptionsForSeat: (tableId: string, seat: string) =>
      run('DELETE FROM push_subscriptions WHERE table_id = ? AND seat = ?', tableId, seat).changes,
    deletePushSubscriptionsByEndpoint: (endpoint: string) =>
      run('DELETE FROM push_subscriptions WHERE endpoint = ?', endpoint).changes,
    pushSubscriptionsForSeat: (tableId: string, seat: string) =>
      all<PushSubscriptionRow>('SELECT table_id, seat, endpoint, p256dh, auth, warn_low_time, updated FROM push_subscriptions WHERE table_id = ? AND seat = ?', tableId, seat),
    pushSubscriptionsForSeats: (tableId: string, seats: string[]) => {
      if (!seats.length) return [] as PushSubscriptionRow[];
      const placeholders = seats.map(() => '?').join(', ');
      return all<PushSubscriptionRow>(
        `SELECT table_id, seat, endpoint, p256dh, auth, warn_low_time, updated FROM push_subscriptions WHERE table_id = ? AND seat IN (${placeholders})`,
        tableId, ...seats,
      );
    },
    /** Takes a player's name and alerts off one table. Their browser id stays until the table's names go, or a player could
     * slip out of a block by asking. */
    forgetSeat: (tableId: string, seat: string) =>
      db.transaction(() => {
        run('UPDATE seats SET nickname = ? WHERE table_id = ? AND seat = ?', seatLabel(seat), tableId, seat);
        return { subscriptions: run('DELETE FROM push_subscriptions WHERE table_id = ? AND seat = ?', tableId, seat).changes };
      }),
    /** Notes that chat at this table was hidden, for the sweep to delete. Called on both sides of the room's work, so a stop in
     * between leaves the note. */
    noteHidden: (tableId: string, now: number) => run('UPDATE tables SET hidden_from = COALESCE(hidden_from, ?), forgets = forgets + 1 WHERE table_id = ?', now, tableId),
    /** Notes that this table's room may hold a recording, before it is given one. */
    noteRecording: (tableId: string, now: number) => run('UPDATE tables SET recordings_from = COALESCE(recordings_from, ?), forgets = forgets + 1 WHERE table_id = ?', now, tableId),
    /** Deletes at most `limit` rows of each kind that stands on its own, and says how many. `before` holds the last moment
     * each kind is too old at. */
    deleteOldRows(before: { recoveryCodes: number; comments: number; issueReports: number; messageReports: number; blocks: number; waitlist: number; endedIds: number }, now: number, limit: number) {
      const old = (table: string, where: string, ...args: Arg[]) =>
        run(`DELETE FROM ${table} WHERE rowid IN (SELECT rowid FROM ${table} WHERE ${where} LIMIT ?)`, ...args, limit).changes;
      return db.transaction(() => ({
        recoveryCodes: old('reclaim_tokens', 'COALESCE(redeemed, expires) <= ?', before.recoveryCodes),
        recoveryAttempts: old('reclaim_attempts', 'attempted <= ?', now - RECLAIM_ATTEMPT_WINDOW_MS),
        visitCounts: old('visits', 'resets <= ?', now),
        // A browser may sign up again at a table that is over.
        subscriptions: old('push_subscriptions', 'EXISTS (SELECT 1 FROM tables t WHERE t.table_id = push_subscriptions.table_id AND t.ended IS NOT NULL)'),
        comments: run('UPDATE feedback SET comment = NULL WHERE rowid IN (SELECT rowid FROM feedback WHERE comment IS NOT NULL AND submitted <= ? LIMIT ?)', before.comments, limit).changes,
        issueReports: old('issue_reports', 'submitted <= ?', before.issueReports),
        messageReports: old('message_reports', 'submitted <= ?', before.messageReports),
        blocks: old('blocks', 'created <= ?', before.blocks),
        waitlist: old('waitlist', 'created <= ?', before.waitlist),
        endedIds: old('ended_ids', 'ended <= ?', before.endedIds),
      }));
    },
    /** The next tables with something to delete, after row `after`. */
    dueTables: (before: TableCutoffs, after: number, limit: number) =>
      all<{ n: number; table_id: string }>(
        `SELECT rowid AS n, table_id FROM tables WHERE rowid > ?7 AND (${UNFINISHED} OR ${CHAT_DUE} OR ${NAMES_DUE} OR ${HIDDEN_DUE} OR ${RECORDINGS_DUE} IS NOT NULL) ORDER BY rowid LIMIT ?8`,
        before.unfinishedTables, before.chat, before.names, before.removedChat, before.recordings, before.recordingsInPlay, after, limit),
    dueParts(id: string, before: TableCutoffs): Due | null {
      const t = one<Record<'unfinished' | 'chat' | 'names' | 'hidden' | 'recordings', number | null> & { forgets: number }>(
        `SELECT ${UNFINISHED} AS unfinished, ${CHAT_DUE} AS chat, ${NAMES_DUE} AS names, ${HIDDEN_DUE} AS hidden, ${RECORDINGS_DUE} AS recordings, forgets FROM tables WHERE table_id = ?7`,
        before.unfinishedTables, before.chat, before.names, before.removedChat, before.recordings, before.recordingsInPlay, id);
      return t ? { unfinished: !!t.unfinished, chat: !!t.chat, names: !!t.names, hidden: !!t.hidden, recordings: t.recordings, forgets: t.forgets } : null;
    },
    /** A game the room says is over, whose end the catalogue never heard. It ended with its last move. */
    recordLostEnd: (id: string, end: { moves: number; winners: string[]; scores: Record<string, number> | null }) =>
      run('UPDATE tables SET moves = ?, ended = COALESCE(last_move, started, created), winners = ?, scores = ? WHERE table_id = ? AND ended IS NULL', end.moves, JSON.stringify(end.winners), end.scores && JSON.stringify(end.scores), id),
    /** Records what a table's room has dropped, and drops the catalogue's own names. `from` holds the oldest hidden chat and
     * the oldest recording the room still has. Returns how many names went. */
    markCleared: (id: string, { chat, names, forgets }: Due, from: { hidden: number | null; recordings: number | null }, now: number) =>
      db.transaction(() => {
        run('UPDATE tables SET hidden_from = ?, recordings_from = ? WHERE table_id = ? AND forgets = ?', from.hidden, from.recordings, id, forgets);
        if (chat) run('UPDATE tables SET chat_cleared = ? WHERE table_id = ?', now, id);
        if (!names) return 0;
        run('UPDATE tables SET names_cleared = ? WHERE table_id = ?', now, id);
        const seats = all<{ seat: string }>('SELECT seat FROM seats WHERE table_id = ?', id);
        for (const { seat } of seats) run('UPDATE seats SET nickname = ?, tester_id = NULL WHERE table_id = ? AND seat = ?', seatLabel(seat), id, seat);
        return seats.length;
      }),
    /** The table this one is the rematch of. */
    rematchOf: (id: string) => one<{ table_id: string }>('SELECT table_id FROM tables WHERE rematch_table_id = ?', id)?.table_id,
    /** Deletes an unfinished table whose room is gone. Reports of its messages have their own period. */
    deleteTable: (id: string) =>
      db.transaction(() => {
        const gone = (table: string) => run(`DELETE FROM ${table} WHERE table_id = ?`, id).changes;
        run('UPDATE versions SET lapsed = lapsed + 1 WHERE version_id = (SELECT version_id FROM tables WHERE table_id = ?)', id);
        run('UPDATE tables SET rematch_table_id = NULL WHERE rematch_table_id = ?', id);
        const counts = { names: gone('seats'), subscriptions: gone('push_subscriptions'), recoveryCodes: gone('reclaim_tokens'), recoveryAttempts: gone('reclaim_attempts'), issueReports: gone('issue_reports') };
        gone('feedback');
        gone('seat_devices');
        gone('tables');
        return counts;
      }),
  };
}

export type Catalog = ReturnType<typeof catalogOn>;
