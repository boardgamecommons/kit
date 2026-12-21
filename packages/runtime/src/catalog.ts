// The control plane's catalog: versions, the one private link per game, tables, the seats testers took, and
// revocations. Bundle bytes live in R2, not here. The SQL runs on a `Db`: node:sqlite in the Reference host, a
// Catalog Durable Object's SQLite in the hosted host (ticket 58). Both are synchronous.
import { DatabaseSync } from 'node:sqlite';

type Arg = string | number | null;
/** The synchronous SQL a catalogue needs. */
export type Db = {
  exec(sql: string): void;
  one<T>(sql: string, ...args: Arg[]): T | undefined;
  all<T>(sql: string, ...args: Arg[]): T[];
  /** `changes` counts the rows the statement wrote. */
  run(sql: string, ...args: Arg[]): { changes: number };
  /** Runs `fn` atomically: all of its writes or none. */
  transaction<T>(fn: () => T): T;
};

/** A `Db` on a node:sqlite file. */
export function nodeDb(file: string): Db & { close(): void } {
  const db = new DatabaseSync(file);
  return {
    close: () => db.close(),
    exec: (sql) => db.exec(sql),
    one: <T>(sql: string, ...args: Arg[]) => db.prepare(sql).get(...args) as T | undefined,
    all: <T>(sql: string, ...args: Arg[]) => db.prepare(sql).all(...args) as T[],
    run: (sql, ...args) => ({ changes: Number(db.prepare(sql).run(...args).changes) }),
    transaction(fn) {
      db.exec('BEGIN');
      try {
        const r = fn();
        db.exec('COMMIT');
        return r;
      } catch (e) {
        db.exec('ROLLBACK');
        throw e;
      }
    },
  };
}

export type Version = { version_id: string; game_id: string; semver: string; name: string; digest: string; ui: string | null; min_seats: number; max_seats: number; ai: string | null; host_protocol: number; revoked: string | null; created: number };
export type Table = { table_id: string; version_id: string; link_token: string; seats: number; bots: string; turn_seconds: number | null; created: number;
  /** Playtest results (R-6, ADR 0003): the room reports each commit; `ended` and `winners` (JSON) once it has an outcome. */
  moves: number; last_move: number | null; ended: number | null; winners: string | null };

/** The Reference host's catalogue, on a node:sqlite file. */
export function openCatalog(file: string) {
  const db = nodeDb(file);
  return { ...catalogOn(db), close: () => db.close() };
}

/** The catalogue's queries on any `Db`, creating and migrating its tables first. */
export function catalogOn(db: Db) {
  db.exec(`
    CREATE TABLE IF NOT EXISTS versions (version_id TEXT PRIMARY KEY, game_id TEXT NOT NULL, semver TEXT NOT NULL, name TEXT NOT NULL,
      digest TEXT NOT NULL, ui TEXT, min_seats INTEGER NOT NULL, max_seats INTEGER NOT NULL, revoked TEXT, created INTEGER NOT NULL, UNIQUE (game_id, semver));
    CREATE TABLE IF NOT EXISTS games (game_id TEXT PRIMARY KEY, link_token TEXT NOT NULL UNIQUE, latest TEXT NOT NULL);
    CREATE TABLE IF NOT EXISTS tables (table_id TEXT PRIMARY KEY, version_id TEXT NOT NULL, link_token TEXT NOT NULL, seats INTEGER NOT NULL,
      bots TEXT NOT NULL, turn_seconds INTEGER, created INTEGER NOT NULL);
    CREATE TABLE IF NOT EXISTS seats (token TEXT PRIMARY KEY, table_id TEXT NOT NULL, seat TEXT NOT NULL, nickname TEXT NOT NULL, link_token TEXT NOT NULL,
      joined INTEGER NOT NULL, UNIQUE (table_id, seat));
    CREATE TABLE IF NOT EXISTS designers (designer_id TEXT PRIMARY KEY, name TEXT NOT NULL, token_hash TEXT NOT NULL UNIQUE, created INTEGER NOT NULL,
      withdrawn INTEGER);
    CREATE TABLE IF NOT EXISTS settings (k TEXT PRIMARY KEY, v TEXT NOT NULL);
    CREATE TABLE IF NOT EXISTS feedback (table_id TEXT NOT NULL, seat TEXT NOT NULL, rating INTEGER NOT NULL, comment TEXT, submitted INTEGER NOT NULL,
      PRIMARY KEY (table_id, seat));
    CREATE TABLE IF NOT EXISTS reclaim_tokens (token_hash TEXT PRIMARY KEY, code_hash TEXT NOT NULL, table_id TEXT NOT NULL, seat TEXT NOT NULL,
      expires INTEGER NOT NULL, redeemed INTEGER);
    CREATE INDEX IF NOT EXISTS idx_versions_game_created ON versions(game_id, created);
    CREATE INDEX IF NOT EXISTS idx_tables_version_created ON tables(version_id, created);
    CREATE INDEX IF NOT EXISTS idx_tables_created ON tables(created);
    CREATE INDEX IF NOT EXISTS idx_seats_link_token ON seats(link_token);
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
  const { one, all, run } = db;

  return {
    version: (id: string) => one<Version>('SELECT * FROM versions WHERE version_id = ?', id),
    versionBySemver: (gameId: string, semver: string) => one<Version>('SELECT * FROM versions WHERE game_id = ? AND semver = ?', gameId, semver),
    game: (gameId: string) => one<{ game_id: string; link_token: string; latest: string; owner: string | null }>('SELECT * FROM games WHERE game_id = ?', gameId),
    gameByLink: (token: string) => one<{ game_id: string; link_token: string; latest: string }>('SELECT * FROM games WHERE link_token = ?', token),
    /** Adds a version and moves the game's link to it, creating the link on a first publish. */
    addVersion(v: Omit<Version, 'revoked' | 'created' | 'host_protocol'> & { host_protocol?: number }, newLinkToken: string, owner: string | null = null) {
      db.transaction(() => {
        run('INSERT INTO versions (version_id, game_id, semver, name, digest, ui, min_seats, max_seats, ai, host_protocol, created) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)', v.version_id, v.game_id, v.semver, v.name, v.digest, v.ui, v.min_seats, v.max_seats, v.ai, v.host_protocol ?? 1, Date.now());
        run('INSERT INTO games (game_id, link_token, latest, owner) VALUES (?, ?, ?, ?) ON CONFLICT (game_id) DO UPDATE SET latest = excluded.latest', v.game_id, newLinkToken, v.version_id, owner);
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
    addTable: (t: Omit<Table, 'created' | 'moves' | 'last_move' | 'ended' | 'winners'>) =>
      run('INSERT INTO tables (table_id, version_id, link_token, seats, bots, turn_seconds, created) VALUES (?, ?, ?, ?, ?, ?, ?)', t.table_id, t.version_id, t.link_token, t.seats, t.bots, t.turn_seconds, Date.now()),
    dropTable: (id: string) => run('DELETE FROM tables WHERE table_id = ?', id),
    /** A room committed: its log length now, and the winners once the match has an outcome. */
    recordMoves: (id: string, moves: number, winners: string[] | null, now: number) =>
      run('UPDATE tables SET moves = ?, last_move = ?, ended = ?, winners = ? WHERE table_id = ?', moves, now, winners ? now : null, winners && JSON.stringify(winners), id),
    /** One rating per seat per table; false when that seat already rated. */
    addFeedback: (f: { table_id: string; seat: string; rating: number; comment: string | null }) =>
      run('INSERT OR IGNORE INTO feedback (table_id, seat, rating, comment, submitted) VALUES (?, ?, ?, ?, ?)', f.table_id, f.seat, f.rating, f.comment, Date.now()).changes === 1,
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
    seatInfo: (tableId: string, seat: string) => one<{ token: string; nickname: string }>('SELECT token, nickname FROM seats WHERE table_id = ? AND seat = ?', tableId, seat),
    seatFor: (tableId: string, token: string) => one<{ seat: string }>('SELECT seat FROM seats WHERE table_id = ? AND token = ?', tableId, token)?.seat,
    testers: (linkToken: string) => one<{ n: number }>('SELECT COUNT(*) AS n FROM seats WHERE link_token = ?', linkToken)!.n,
    addSeat: (s: { token: string; table_id: string; seat: string; nickname: string; link_token: string }) =>
      run('INSERT INTO seats (token, table_id, seat, nickname, link_token, joined) VALUES (?, ?, ?, ?, ?, ?)', s.token, s.table_id, s.seat, s.nickname, s.link_token, Date.now()),
    rotateSeatToken: (tableId: string, seat: string, newToken: string) =>
      run('UPDATE seats SET token = ? WHERE table_id = ? AND seat = ?', newToken, tableId, seat).changes === 1,
    addReclaimToken(r: { token_hash: string; code_hash: string; table_id: string; seat: string; expires: number; now?: number }) {
      const now = r.now ?? Date.now();
      db.transaction(() => {
        run('DELETE FROM reclaim_tokens WHERE expires <= ?', now);
        run('INSERT INTO reclaim_tokens (token_hash, code_hash, table_id, seat, expires, redeemed) VALUES (?, ?, ?, ?, ?, NULL)',
          r.token_hash, r.code_hash, r.table_id, r.seat, r.expires);
      });
    },
    redeemReclaimToken(tableId: string, hash: string, kind: 'token' | 'code', now: number, newSeatToken: string) {
      return db.transaction(() => {
        const col = kind === 'token' ? 'token_hash' : 'code_hash';
        const row = one<{ token_hash: string; seat: string }>(
          `SELECT token_hash, seat FROM reclaim_tokens WHERE table_id = ? AND ${col} = ? AND redeemed IS NULL AND expires > ?`,
          tableId, hash, now,
        );
        if (!row) return null;
        if (run('UPDATE reclaim_tokens SET redeemed = ? WHERE token_hash = ? AND redeemed IS NULL', now, row.token_hash).changes !== 1) return null;
        run('DELETE FROM reclaim_tokens WHERE table_id = ? AND seat = ? AND redeemed IS NULL', tableId, row.seat);
        if (run('UPDATE seats SET token = ? WHERE table_id = ? AND seat = ?', newSeatToken, tableId, row.seat).changes !== 1) return null;
        const seatRow = one<{ nickname: string }>('SELECT nickname FROM seats WHERE table_id = ? AND seat = ?', tableId, row.seat);
        if (!seatRow) return null;
        return { seat: row.seat, nickname: seatRow.nickname, token: newSeatToken };
      });
    },
  };
}

export type Catalog = ReturnType<typeof catalogOn>;
