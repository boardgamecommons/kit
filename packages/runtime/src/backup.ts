// `bgc host export` and `bgc host import` (boardgamecommons#100): a stopped Reference host's data folder to one file, and
// that file to a new folder. The file is gzipped JSON lines: a header, then the catalogue's rows, the bundles, the rooms
// and a last line with the counts. It holds seeds, seat tokens and hidden state, so it is written for its owner alone and
// no message quotes it. Tables are read from the databases by name, so a new table or column needs no change here.
import { randomBytes } from 'node:crypto';
import { chmodSync, createReadStream, createWriteStream, existsSync, mkdirSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { DatabaseSync, type SQLInputValue } from 'node:sqlite';
import { pipeline } from 'node:stream/promises';
import { createGunzip, createGzip } from 'node:zlib';
import { catalogOn } from './catalog.ts';
import { IMPORTING, holdDataDir, isEmptyDataDir, nodeDb, openCatalog } from './catalog-node.ts';
import { COMPATIBILITY_DATE, bundleStorage, bundleWorker, catalogFile, loadLocalDep, roomStorage, roomsDir } from './miniflare.ts';

const FORMAT = 'bgc-host-backup';
const FORMAT_VERSION = 1;
/** Counts per visitor address that run out within a day: no use in a backup. */
const LEFT_OUT = ['visits'];

type Row = Record<string, string | number | null>;
type SavedTable = { name: string; create: string };
export type SavedRoom = { tableId: string; alarm: number | null; tables: (SavedTable & { rows: Row[] })[] };
type Counts = { tables: number; bundles: number; rooms: number; rows: number };
type Header = { format: string; version: number; kit: string; exportedAt: number; catalog: SavedTable[] };
type Line = { row: Row; of: string } | { bundle: string; base64: string } | { room: SavedRoom } | { end: Counts };

export interface HostBackup {
  /** Tables in the catalogue, finished ones too. */
  tables: number;
  /** Files of published versions. */
  bundles: number;
  /** Tables whose match was saved. Fewer than `tables` when the host had already lost some. */
  rooms: number;
}

const tablesIn = (db: DatabaseSync) =>
  (db.prepare("SELECT name, sql AS \"create\" FROM sqlite_master WHERE type = 'table' ORDER BY rowid").all() as SavedTable[])
    .filter(({ name }) => !/^(sqlite_|_cf_)/.test(name));

/** In the order they were written: some queries break ties by it. */
function* rowsOf(db: DatabaseSync, table: string): Generator<Row> {
  for (const row of db.prepare(`SELECT * FROM "${table}" ORDER BY rowid`).iterate()) {
    if (Object.values(row).some((v) => v instanceof Uint8Array)) throw new Error(`The table "${table}" holds binary values, which a backup can't carry yet.`);
    yield row as Row;
  }
}

function* roomsIn(dataDir: string): Generator<SavedRoom> {
  const dir = roomsDir(dataDir);
  if (!existsSync(dir)) return;
  const metadata = new DatabaseSync(join(dir, 'metadata.sqlite'), { readOnly: true });
  try {
    const alarmOf = metadata.prepare('SELECT scheduled_time / 1000000 AS ms FROM _cf_ALARM WHERE actor_id = ?');
    for (const file of readdirSync(dir)) {
      const id = file.match(/^([0-9a-f]{64})\.sqlite$/)?.[1];
      if (!id) continue;
      const db = new DatabaseSync(join(dir, file), { readOnly: true });
      try {
        const tables = tablesIn(db).map((t) => ({ ...t, rows: [...rowsOf(db, t.name)] }));
        const meta = tables.find((t) => t.name === 'kv')?.rows.find((r) => r.k === 'meta');
        const tableId = meta && JSON.parse(meta.v as string).tableId;
        if (tableId) yield { tableId, alarm: (alarmOf.get(id) as { ms: number } | undefined)?.ms ?? null, tables };
      } finally {
        db.close();
      }
    }
  } finally {
    metadata.close();
  }
}

async function miniflare(options: object) {
  const { Miniflare } = await loadLocalDep('miniflare', () => import('miniflare'));
  return new Miniflare({ modules: true, compatibilityDate: COMPATIBILITY_DATE, host: '127.0.0.1', port: 0, ...options } as ConstructorParameters<typeof Miniflare>[0]);
}

/** Writes everything a stopped host holds to a new file that only its owner can read. */
export async function exportHost(dataDir: string, file: string): Promise<HostBackup> {
  const dir = resolve(dataDir);
  if (!existsSync(catalogFile(dir))) throw new Error(`${dir} is not a host's data folder: it has no catalog.sqlite.`);
  if (existsSync(file)) throw new Error(`${file} already exists. Give a new file name.`);
  const release = holdDataDir(dir);
  const counts: Counts = { tables: 0, bundles: 0, rooms: 0, rows: 0 };
  try {
    const db = new DatabaseSync(catalogFile(dir), { readOnly: true });
    const mf = await miniflare({ script: 'export default {}', ...bundleStorage(dir) });
    try {
      const bucket: any = await mf.getR2Bucket('BUNDLES');
      const lines = async function* (): AsyncGenerator<Header | Line> {
        const catalog = tablesIn(db).filter((t) => !LEFT_OUT.includes(t.name));
        const { version: kit } = JSON.parse(readFileSync(resolve(import.meta.dirname, '../package.json'), 'utf8'));
        yield { format: FORMAT, version: FORMAT_VERSION, kit, exportedAt: Date.now(), catalog };
        const known = new Set<string>();
        for (const { name } of catalog) {
          for (const row of rowsOf(db, name)) {
            if (name === 'tables') known.add(row.table_id as string);
            counts.rows++;
            yield { of: name, row };
          }
        }
        counts.tables = known.size;
        for (let cursor: string | undefined, more = true; more; ) {
          const page = await bucket.list({ cursor });
          for (const { key } of page.objects) {
            counts.bundles++;
            yield { bundle: key, base64: Buffer.from(await (await bucket.get(key)).arrayBuffer()).toString('base64') };
          }
          more = page.truncated;
          cursor = page.cursor;
        }
        for (const room of roomsIn(dir)) {
          if (!known.has(room.tableId)) continue; // a table that was never offered to anyone: its creation failed
          counts.rooms++;
          yield { room };
        }
        yield { end: counts };
      };
      const text = async function* () {
        for await (const line of lines()) yield `${JSON.stringify(line)}\n`;
      };
      await pipeline(text, createGzip(), createWriteStream(file, { flags: 'wx', mode: 0o600, flush: true })).catch((e) => {
        if (e.code !== 'EEXIST') rmSync(file, { force: true });
        throw e;
      });
    } finally {
      await mf.dispose();
      db.close();
    }
  } finally {
    release();
  }
  return { tables: counts.tables, bundles: counts.bundles, rooms: counts.rooms };
}

const damaged = (file: string, cause?: unknown) => new Error(`${file} is not a whole backup. Use another copy.`, { cause });

/** The file's lines. A JSON error quotes what it could not read, so it never leaves here. */
async function* linesOf(file: string, source: AsyncIterable<Buffer>): AsyncGenerator<unknown> {
  let parts: Buffer[] = [];
  for await (const chunk of source) {
    let from = 0;
    for (let at = chunk.indexOf(10); at >= 0; at = chunk.indexOf(10, from)) {
      parts.push(chunk.subarray(from, at));
      const text = Buffer.concat(parts).toString('utf8');
      parts = [];
      from = at + 1;
      let line: unknown;
      try {
        line = JSON.parse(text);
      } catch {
        throw damaged(file);
      }
      yield line;
    }
    parts.push(chunk.subarray(from));
  }
}

/** Each catalogue table's columns. Refuses tables or columns this Kit does not know: dropping them would lose what a newer
 * one relies on. */
function checkSchema(header: Header, file: string): Map<string, Set<string>> {
  const now = nodeDb(':memory:');
  const then = new DatabaseSync(':memory:');
  try {
    catalogOn(now);
    const tables = new Map<string, Set<string>>();
    for (const { name, create } of header.catalog) {
      if (!/^\w+$/.test(name) || !/^CREATE TABLE /.test(create)) throw damaged(file);
      then.prepare(create).run(); // prepare() reads one statement and no more
      const known = now.all<{ name: string }>(`PRAGMA table_info("${name}")`).map((c) => c.name);
      const columns = then.prepare(`PRAGMA table_info("${name}")`).all().map((c) => c.name as string);
      if (!columns.length) throw damaged(file); // the statement made some other table
      const unknown = columns.find((c) => !known.includes(c));
      if (unknown) throw new Error(`${file} was made by a newer Kit (${header.kit}): this one has no "${name}.${unknown}". Import it with that version or a later one.`);
      tables.set(name, new Set(columns));
    }
    return tables;
  } finally {
    now.close();
    then.close();
  }
}

/** Fills a new or empty folder from a backup. A failed import leaves nothing of it there, and one that was cut off leaves a
 * folder no host will start on. */
export async function importHost(file: string, dataDir: string): Promise<HostBackup> {
  const dir = resolve(dataDir);
  if (!existsSync(file)) throw new Error(`There is no file at ${file}.`);
  const mustBeEmpty = () => {
    if (!isEmptyDataDir(dir)) throw new Error(`${dir} is not empty. Import into a new folder.`);
  };
  if (existsSync(dir)) mustBeEmpty();
  const { build } = await loadLocalDep('esbuild', () => import('esbuild'));
  const script = await bundleWorker(build, 'restore.ts');
  mkdirSync(dir, { recursive: true, mode: 0o700 });
  const release = holdDataDir(dir);
  try {
    mustBeEmpty(); // again, now that no other import can fill it
    chmodSync(dir, 0o700); // the folder may have been there already, open to everyone
    writeFileSync(join(dir, IMPORTING), '');
  } catch (e) {
    release();
    throw e;
  }
  const seen: Counts = { tables: 0, bundles: 0, rooms: 0, rows: 0 };
  let done = false;
  const key = randomBytes(16).toString('hex');
  let mf: Awaited<ReturnType<typeof miniflare>> | undefined;
  let db: DatabaseSync | undefined;
  try {
    await pipeline(createReadStream(file), createGunzip(), async (source) => {
      const lines = linesOf(file, source);
      const header = (await lines.next()).value as Header | undefined;
      if (header?.format !== FORMAT) throw damaged(file);
      if (header.version > FORMAT_VERSION) throw new Error(`${file} was made by a newer Kit (${header.kit}). Import it with that version or a later one.`);
      const columnsOf = checkSchema(header, file);
      const pausedMs = Date.now() - header.exportedAt;

      mf = await miniflare({ script, bindings: { INTERNAL_KEY: key }, ...roomStorage(dir), ...bundleStorage(dir) });
      const bucket: any = await mf.getR2Bucket('BUNDLES');
      // One transaction, committed last: until then the folder holds no host.
      db = new DatabaseSync(catalogFile(dir));
      db.exec('BEGIN');
      for (const { create } of header.catalog) db.prepare(create).run();

      for await (const line of lines as AsyncGenerator<Line>) {
        if (done) throw damaged(file);
        if ('row' in line) {
          const columns = Object.keys(line.row);
          if (!columns.length || !columns.every((c) => columnsOf.get(line.of)?.has(c))) throw damaged(file);
          db.prepare(`INSERT INTO "${line.of}" (${columns.map((c) => `"${c}"`).join(', ')}) VALUES (${columns.map(() => '?').join(', ')})`).run(...(Object.values(line.row) as SQLInputValue[]));
          seen.rows++;
          if (line.of === 'tables') seen.tables++;
        } else if ('bundle' in line) {
          await bucket.put(line.bundle, Buffer.from(line.base64, 'base64'));
          seen.bundles++;
        } else if ('room' in line) {
          const res = await mf.dispatchFetch(`http://room/room/${line.room.tableId}/restore`, { method: 'POST', headers: { 'x-bgc-key': key }, body: JSON.stringify({ room: line.room, pausedMs }) });
          if (!res.ok) throw new Error(((await res.json().catch(() => null)) as { error?: string } | null)?.error ?? `A table could not be restored (${res.status}).`);
          seen.rooms++;
        } else if ('end' in line) {
          if (Object.entries(seen).some(([k, n]) => line.end[k as keyof Counts] !== n)) throw damaged(file);
          done = true;
        } else throw damaged(file);
      }
      if (!done) throw damaged(file);
      db.exec('COMMIT');
    });
    db!.close();
    db = undefined;
    openCatalog(catalogFile(dir)).close(); // brings an older catalogue up to date
  } catch (e) {
    done = false;
    throw String((e as { code?: unknown }).code).startsWith('Z_') ? damaged(file, e) : e;
  } finally {
    db?.close();
    await mf?.dispose();
    // The folder was empty, so all of it came from this import. The mark goes last.
    if (!done) for (const f of ['catalog.sqlite', 'catalog.sqlite-journal', 'do', 'r2']) rmSync(join(dir, f), { recursive: true, force: true, maxRetries: 5 });
    rmSync(join(dir, IMPORTING));
    release();
  }
  return { tables: seen.tables, bundles: seen.bundles, rooms: seen.rooms };
}
