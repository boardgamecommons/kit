// R-1 (proxy): server-authoritative match per room with event log, snapshots and alarm-driven turn clocks.
// Acceptance: idle async rooms cost nothing measurable (S-2).
// Proxy, no Cloudflare bill: room code holds no timers, idle rooms write nothing to disk, the turn clock is a
// storage alarm, and every room wakes from storage after the whole runtime restarts.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { Seat, api, createTable, join as joinTable, push, root, withStack } from './lib.ts';

const walk = (dir: string): string[] =>
  readdirSync(dir).flatMap((f) => (statSync(join(dir, f)).isDirectory() ? walk(join(dir, f)) : [join(dir, f)]));
const snapshot = (dir: string) => new Map(walk(dir).map((f) => [f, `${statSync(f).size}:${statSync(f).mtimeMs}`]));

test('room code, which runs in workerd, uses alarms and never interval or timeout timers', () => {
  const src = walk(join(root, 'packages/runtime/src/worker')).filter((f) => f.endsWith('.ts'));
  assert.ok(src.length > 0);
  const text = src.map((f) => readFileSync(f, 'utf8')).join('\n');
  assert.doesNotMatch(text, /\bset(Interval|Timeout)\s*\(/);
  assert.match(text, /setAlarm\s*\(/);
});

test('a move writes its own log row, not the whole record again: the snapshot stays the same size as the log grows', async () => {
  await withStack(async (stack) => {
    const { linkToken } = await push(stack, `${root}/packages/games/hearts`);
    const { tableId } = await createTable(stack, linkToken, 4, [1, 2, 3]);
    const me = await joinTable(stack, tableId, 'writes');
    const seat = new Seat(stack, tableId, me.token);
    let frame = await seat.connect();
    // The room's own SQLite file: the largest kv row is the snapshot.
    const snapshotBytes = () => {
      const files = walk(join(stack.dataDir, 'do')).filter((f) => f.endsWith('.sqlite'));
      let most = 0;
      for (const f of files) {
        const db = new DatabaseSync(f, { readOnly: true });
        try {
          for (const r of db.prepare('SELECT length(v) AS n FROM kv').all() as { n: number }[]) most = Math.max(most, r.n);
        } catch {} // not a room file
        db.close();
      }
      return most;
    };
    const sizes: { seq: number; bytes: number }[] = [];
    for (let i = 0; i < 40 && !frame.outcome; i++) {
      seat.send({ t: 'move', move: frame.legalMoves[0], clientMoveId: `w${i}` });
      // The bots' moves come one frame each; the last is the one that needs this seat again.
      frame = ((await seat.next((m) => m.t === 'frame' && m.frame.seq > frame.seq && (m.frame.legalMoves.length > 0 || !!m.frame.outcome), 30_000)) as any).frame;
      if (i === 5 || i === 39) sizes.push({ seq: frame.seq, bytes: snapshotBytes() });
    }
    seat.close();
    const [early, late] = sizes;
    assert.ok(early.bytes > 500, `found the room's snapshot row (${early.bytes} bytes)`);
    assert.ok(late.seq - early.seq >= 100, `the log grew by ${late.seq - early.seq} entries`);
    // Before the fix the snapshot carried the whole log, about 150 bytes an entry.
    assert.ok(late.bytes - early.bytes < 2000, `the snapshot grew from ${early.bytes} to ${late.bytes} bytes over ${late.seq - early.seq} moves`);
    await stack.restart();
    const again = new Seat(stack, tableId, me.token);
    assert.deepEqual(await again.connect(), frame, 'the room rebuilt the same frame, log included, from storage');
    again.close();
  });
});

test('50 idle async rooms write nothing for 5 s, a 1 s turn clock fires from an alarm, and rooms wake intact after a restart', async () => {
  await withStack(async (stack) => {
    const { linkToken } = await push(stack, `${root}/packages/games/hex`);
    const tables: { tableId: string; token: string }[] = [];
    // One human and one bot per room: a private link admits 50 testers (R-4), so 50 rooms seat 50 humans.
    for (let i = 0; i < 50; i++) {
      const { tableId } = await createTable(stack, linkToken, 2, [1]);
      const a = await joinTable(stack, tableId, `tester${i}`);
      const s = new Seat(stack, tableId, a.token);
      const f = await s.connect();
      s.send({ t: 'move', move: f.legalMoves[0], clientMoveId: 'first' });
      await s.next((m) => m.t === 'frame' && m.frame.seq > f.seq);
      s.close();
      tables.push({ tableId, token: a.token });
    }
    const frames = async () => Promise.all(tables.map(async (t) => { const s = new Seat(stack, t.tableId, t.token); const f = await s.connect(); s.close(); return f; }));
    const before = await frames();
    // Let SQLite finish writes left over from the setup traffic, then watch everything rooms could write.
    // Not r2/: Miniflare rewrites its R2 bucket index once, about 10 s after a push, with no room running
    // (measured 2026-11-28 on macOS and Linux). That is the bundle store's housekeeping, not a room.
    await new Promise((r) => setTimeout(r, 4000));
    const roomStorage = (m: Map<string, string>) => new Map([...m].filter(([f]) => !f.startsWith(join(stack.dataDir, 'r2'))));
    const quiet = roomStorage(snapshot(stack.dataDir));
    await new Promise((r) => setTimeout(r, 5000));
    const after = roomStorage(snapshot(stack.dataDir));
    const changed = [...after].filter(([f, v]) => quiet.get(f) !== v).map(([f]) => f);
    assert.deepEqual(changed, [], 'idle rooms touched storage');

    const clock = await push(stack, `${root}/packages/games/terraces`);
    const { tableId } = await createTable(stack, clock.linkToken, 2, [], { turnSeconds: 1 });
    await joinTable(stack, tableId, 'slow');
    await joinTable(stack, tableId, 'slower');
    let log: any[] = [];
    for (let i = 0; i < 40 && !log.some((e) => e.events.some((ev: any) => ev.type === 'turn-timeout')); i++) {
      await new Promise((r) => setTimeout(r, 250));
      log = (await api(stack, 'GET', `/api/v1/tables/${tableId}/log`)).body.log;
    }
    assert.ok(log.some((e) => e.events.some((ev: any) => ev.type === 'turn-timeout')), 'turn clock fired');

    await stack.restart();
    assert.deepEqual(await frames(), before, 'every room woke from storage with the same view');
  });
});
