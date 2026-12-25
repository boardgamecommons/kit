/// <reference path="./workerd.d.ts" />
// The Worker `bgc host import` runs in place of the room's own (index.ts): same class name and storage, so a room it
// fills is the room the host wakes. It plays nothing.
import { MatchRoom as Room } from './index.ts';
import type { SavedRoom } from '../backup.ts';

export { default } from './index.ts';

/** A name this file puts inside a statement. */
const quoted = (name: string) => {
  if (!/^\w+$/.test(name)) throw new Error(`"${name}" is not a table or column name.`);
  return `"${name}"`;
};

export class MatchRoom extends Room {
  /** Fills this room, which must be new. Its turn clock runs on from where it stood at the export. */
  async fetch(req: Request): Promise<Response> {
    const { room, pausedMs } = (await req.json()) as { room: SavedRoom; pausedMs: number };
    const { sql } = this.ctx.storage;
    try {
      this.ctx.storage.transactionSync(() => {
        for (const { name, create, rows } of room.tables) {
          const known = sql.exec(`PRAGMA table_info(${quoted(name)})`).toArray().map((c) => c.name);
          const damaged = () => new Error(`The backup's table "${name}" is damaged.`);
          if (!/^CREATE TABLE [^;]+$/.test(create)) throw damaged();
          // As the export had it, so that a room from an older Kit goes through the same upgrade as any other when it wakes.
          sql.exec(`DROP TABLE IF EXISTS ${quoted(name)}`);
          sql.exec(create);
          const columns = sql.exec(`PRAGMA table_info(${quoted(name)})`).toArray().map((c) => c.name as string);
          if (!columns.length) throw damaged(); // the statement made some other table
          if (columns.some((c) => !known.includes(c))) throw new Error('The backup was made by a newer Kit. Import it with that version or a later one.');
          const insert = `INSERT INTO ${quoted(name)} (${columns.map(quoted).join(', ')}) VALUES (${columns.map(() => '?').join(', ')})`;
          for (const row of rows) {
            if (Object.keys(row).length !== columns.length || columns.some((c) => !(c in row))) throw damaged();
            sql.exec(insert, ...columns.map((c) => row[c]));
          }
        }
        if (room.alarm === null) return;
        const meta = this.get('meta');
        for (const k of ['turnDeadlineMs', 'warningSentDeadlineMs']) if (typeof meta?.[k] === 'number') meta[k] += pausedMs;
        if (meta?.hold) meta.hold = { until: meta.hold.until + pausedMs, then: meta.hold.then && meta.hold.then + pausedMs };
        this.put('meta', meta);
      });
      if (room.alarm !== null) await this.ctx.storage.setAlarm(room.alarm + pausedMs);
      return Response.json({});
    } catch (e) {
      return Response.json({ error: (e as Error).message }, { status: 422 });
    }
  }

  /** A turn that runs out during the import stays due, for the host to play when it starts. */
  async alarm() {
    await this.ctx.storage.setAlarm(Date.now() + 1000);
  }
}
