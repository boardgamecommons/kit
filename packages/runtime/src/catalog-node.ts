// Node-only SQLite helpers for the Reference host's catalogue. Kept separate from catalog.ts so Worker
// bundles that import `@boardgamecommons/runtime/catalog` never pull `node:sqlite`.
import { existsSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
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
  try {
    return { ...catalogOn(db), close: () => db.close() };
  } catch (e) {
    db.close();
    throw e;
  }
}

const LOCK = 'host.lock';
/** In a folder from the start of an import until all of it is there. */
export const IMPORTING = 'import-unfinished';

/** The lock file stays when a host stops: deleting it could pull it from under the next process. */
export const isEmptyDataDir = (dataDir: string) => readdirSync(dataDir).every((f) => f === LOCK || f === `${LOCK}-journal`); // SQLite keeps the second while the lock is held

/** Keeps a data folder for one process at a time, so no backup reads a folder a host is writing to. The operating system
 * lets go of the lock if the process dies. Returns the release. */
export function holdDataDir(dataDir: string): () => void {
  const lock = new DatabaseSync(join(dataDir, LOCK));
  try {
    lock.exec('BEGIN EXCLUSIVE');
  } catch (e) {
    lock.close();
    if ((e as { errcode?: number }).errcode === 5) throw new Error(`${dataDir} is in use by a running host. Stop that host first.`, { cause: e });
    throw e;
  }
  if (existsSync(join(dataDir, IMPORTING))) {
    lock.close();
    throw new Error(`${dataDir} holds an import that did not finish. Delete the folder and import the backup again.`);
  }
  return () => lock.close();
}
