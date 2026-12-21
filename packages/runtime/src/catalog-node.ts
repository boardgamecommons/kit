// Node-only SQLite helpers for the Reference host's catalogue. Kept separate from catalog.ts so Worker
// bundles that import `@boardgamecommons/runtime/catalog` never pull `node:sqlite`.
import { DatabaseSync } from 'node:sqlite';
import { catalogOn, type Arg, type Db } from './catalog.ts';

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

/** The Reference host's catalogue, on a node:sqlite file. */
export function openCatalog(file: string) {
  const db = nodeDb(file);
  return { ...catalogOn(db), close: () => db.close() };
}
