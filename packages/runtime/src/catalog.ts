// The control plane's catalog (ADR 0001 (e)): node:sqlite standing in for Postgres. Versions, the one private
// link per game, tables, the seats testers took, and revocations. Bundle bytes live in R2, not here.
import { DatabaseSync } from 'node:sqlite';

export type Version = { version_id: string; game_id: string; semver: string; name: string; digest: string; ui: string | null; min_seats: number; max_seats: number; licence: string | null; ai: string | null; revoked: string | null; created: number };
export type Table = { table_id: string; version_id: string; link_token: string; seats: number; bots: string; turn_seconds: number | null; created: number;
  /** Playtest results (R-6, ADR 0003): the room reports each commit; `ended` and `winners` (JSON) once it has an outcome. */
  moves: number; last_move: number | null; ended: number | null; winners: string | null };

export function openCatalog(file: string) {
  const db = new DatabaseSync(file);
  db.exec(`
    CREATE TABLE IF NOT EXISTS versions (version_id TEXT PRIMARY KEY, game_id TEXT NOT NULL, semver TEXT NOT NULL, name TEXT NOT NULL,
      digest TEXT NOT NULL, ui TEXT, min_seats INTEGER NOT NULL, max_seats INTEGER NOT NULL, revoked TEXT, created INTEGER NOT NULL, UNIQUE (game_id, semver));
    CREATE TABLE IF NOT EXISTS games (game_id TEXT PRIMARY KEY, link_token TEXT NOT NULL UNIQUE, latest TEXT NOT NULL);
    CREATE TABLE IF NOT EXISTS tables (table_id TEXT PRIMARY KEY, version_id TEXT NOT NULL, link_token TEXT NOT NULL, seats INTEGER NOT NULL,
      bots TEXT NOT NULL, turn_seconds INTEGER, created INTEGER NOT NULL);
    CREATE TABLE IF NOT EXISTS seats (token TEXT PRIMARY KEY, table_id TEXT NOT NULL, seat TEXT NOT NULL, nickname TEXT NOT NULL, link_token TEXT NOT NULL,
      joined INTEGER NOT NULL, UNIQUE (table_id, seat));
    CREATE TABLE IF NOT EXISTS feedback (table_id TEXT NOT NULL, seat TEXT NOT NULL, rating INTEGER NOT NULL, comment TEXT, submitted INTEGER NOT NULL,
      PRIMARY KEY (table_id, seat));
  `);
  // PRD C-7 added licence and ai (JSON text) to versions; bring a catalog file from before it along.
  if (!(db.prepare('PRAGMA table_info(versions)').all() as { name: string }[]).some((c) => c.name === 'licence'))
    db.exec('ALTER TABLE versions ADD COLUMN licence TEXT; ALTER TABLE versions ADD COLUMN ai TEXT;');
  // PRD R-6 added playtest results to tables.
  if (!(db.prepare('PRAGMA table_info(tables)').all() as { name: string }[]).some((c) => c.name === 'moves'))
    db.exec('ALTER TABLE tables ADD COLUMN moves INTEGER NOT NULL DEFAULT 0; ALTER TABLE tables ADD COLUMN last_move INTEGER; ALTER TABLE tables ADD COLUMN ended INTEGER; ALTER TABLE tables ADD COLUMN winners TEXT;');
  const one = <T>(sql: string, ...args: (string | number | null)[]) => db.prepare(sql).get(...args) as T | undefined;
  const all = <T>(sql: string, ...args: (string | number | null)[]) => db.prepare(sql).all(...args) as T[];
  const run = (sql: string, ...args: (string | number | null)[]) => db.prepare(sql).run(...args);

  return {
    close: () => db.close(),
    version: (id: string) => one<Version>('SELECT * FROM versions WHERE version_id = ?', id),
    versionBySemver: (gameId: string, semver: string) => one<Version>('SELECT * FROM versions WHERE game_id = ? AND semver = ?', gameId, semver),
    game: (gameId: string) => one<{ game_id: string; link_token: string; latest: string }>('SELECT * FROM games WHERE game_id = ?', gameId),
    gameByLink: (token: string) => one<{ game_id: string; link_token: string; latest: string }>('SELECT * FROM games WHERE link_token = ?', token),
    /** Adds a version and moves the game's link to it, creating the link on a first publish. */
    addVersion(v: Omit<Version, 'revoked' | 'created'>, newLinkToken: string) {
      db.exec('BEGIN');
      try {
        run('INSERT INTO versions (version_id, game_id, semver, name, digest, ui, min_seats, max_seats, licence, ai, created) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)', v.version_id, v.game_id, v.semver, v.name, v.digest, v.ui, v.min_seats, v.max_seats, v.licence, v.ai, Date.now());
        run('INSERT INTO games (game_id, link_token, latest) VALUES (?, ?, ?) ON CONFLICT (game_id) DO UPDATE SET latest = excluded.latest', v.game_id, newLinkToken, v.version_id);
        db.exec('COMMIT');
      } catch (e) {
        db.exec('ROLLBACK');
        throw e;
      }
    },
    revoke: (versionId: string, reason: string) => run('UPDATE versions SET revoked = ? WHERE version_id = ? AND revoked IS NULL', reason, versionId),
    tableCount: () => one<{ n: number }>('SELECT COUNT(*) AS n FROM tables')!.n,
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
    feedbackOn: (versionId: string) =>
      all<{ seat: string; rating: number; comment: string | null; submitted: number }>(
        'SELECT f.seat, f.rating, f.comment, f.submitted FROM feedback f JOIN tables t ON t.table_id = f.table_id WHERE t.version_id = ? ORDER BY f.submitted DESC, f.rowid DESC', versionId),
    table: (id: string) => one<Table>('SELECT * FROM tables WHERE table_id = ?', id),
    tablesOn: (versionId: string) => all<{ table_id: string }>('SELECT table_id FROM tables WHERE version_id = ?', versionId),
    seatsAt: (tableId: string) => all<{ seat: string; nickname: string }>('SELECT seat, nickname FROM seats WHERE table_id = ?', tableId),
    seatFor: (tableId: string, token: string) => one<{ seat: string }>('SELECT seat FROM seats WHERE table_id = ? AND token = ?', tableId, token)?.seat,
    testers: (linkToken: string) => one<{ n: number }>('SELECT COUNT(*) AS n FROM seats WHERE link_token = ?', linkToken)!.n,
    addSeat: (s: { token: string; table_id: string; seat: string; nickname: string; link_token: string }) =>
      run('INSERT INTO seats (token, table_id, seat, nickname, link_token, joined) VALUES (?, ?, ?, ?, ?, ?)', s.token, s.table_id, s.seat, s.nickname, s.link_token, Date.now()),
  };
}

export type Catalog = ReturnType<typeof openCatalog>;
