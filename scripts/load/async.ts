// Spike S-2 (PRD §9): what do slow games cost? Keeps 500 two-player tables going for 48 hours: each player comes by, makes
// a move, looks at the board and leaves, hours apart. At one table in four somebody leaves the tab open the whole time,
// because a room that can't sleep behind an open socket is what would make hosting dear. One visit in ten loses its
// connection straight after the move, and every move must still count once.
//
// Only Cloudflare knows the bill. At the end this prints how much Durable Object duration the same play should cost if
// rooms sleep, and if they don't, to read beside the account's own figure for those hours.
//
// Stop it with Ctrl-C and start it again with the same --state to go on. That file holds the seats' tokens: keep it out of
// Git. With ADMIN_SECRET it raises the host's monthly table limit by the tables it starts; without, the month must have
// room for them. With no address it runs a host on this machine, where only a short run makes sense.
//
// Usage: npm run spike:async -- --host https://host.example --state <file> [--tables 500] [--hours 48] [--moves 12] [--json]
//        npm run spike:async -- --tables 60 --hours 0.008 --moves 6     (about 30 seconds, here)
import { existsSync, readFileSync, renameSync, writeFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { parseArgs } from 'node:util';
import type { Frame, SeatId } from '@boardgamecommons/core';
import { lostMoves } from './audit.ts';
import { Player, each, percentile, wait } from './client.ts';
import { openHost } from './local-host.ts';

const { values } = parseArgs({
  options: {
    host: { type: 'string' }, state: { type: 'string' }, tables: { type: 'string', default: '500' }, hours: { type: 'string', default: '48' },
    moves: { type: 'string', default: '12' }, json: { type: 'boolean', default: false },
  },
});
if (values.host && !values.state) throw new Error('Name a --state file, so that a run that stops can go on.');
const HOUR = 3_600_000;
const AT_ONCE = 20;
const DROP = 0.1;
const LOOK_MS = 30_000;
/** Billed memory of a Durable Object, and what a million GB-seconds cost past the plan's share
 * (developers.cloudflare.com/durable-objects/platform/pricing, read 2026-12-23). */
const GB = 0.128;
const USD_PER_GB_S = 12.5 / 1e6;
/** How long a room might stay awake after each message if sleeping were slow to start. R05's dear case. */
const LINGER_S = 10;

type Sent = { id: string; seat: SeatId; fromSeq: number };
type Table = { tableId: string; seats: { seat: SeatId; token: string }[]; next: number; open: boolean; sent: Sent[]; over?: boolean };
type State = {
  host: string; versionId: string; from: number; to: number; gapMs: number; tables: Table[];
  counts: { visits: number; dropped: number; messages: number; workMs: number[]; errors: string[]; openMs: number };
};

const say = (text: string) => values.json || console.log(text);
const target = await openHost(values.host, 'spike');
const { host } = target;
const file = values.state && resolve(values.state);
let state: State;
let saved = 0;
const save = (now = false) => {
  if (!file || (!now && Date.now() - saved < 1000)) return;
  saved = Date.now();
  writeFileSync(`${file}.new`, JSON.stringify(state), { mode: 0o600 });
  renameSync(`${file}.new`, file); // a run killed here keeps the last whole file
};

async function begin(): Promise<State> {
  const [count, hours, moves] = [Number(values.tables), Number(values.hours), Number(values.moves)];
  if (!(Number.isInteger(count) && count > 0 && count <= 2000) || !(hours > 0 && hours <= 24 * 14) || !(moves >= 1 && moves <= 100)) throw new Error('Use 1 to 2000 tables, up to 336 hours and 1 to 100 moves a table.');
  const { versionId, linkToken } = await host.publish(resolve(import.meta.dirname, '../../packages/games/hex'), { minSeats: 2, maxSeats: 2 }, { id: `spike-async-${Date.now().toString(36)}` });
  try {
    return await fill(versionId, linkToken, count, hours, moves);
  } catch (e) {
    await withdraw(versionId);
    throw e;
  }
}

const withdraw = (versionId: string) => host.call('POST', `versions/${encodeURIComponent(versionId)}/revoke`, { reason: 'A test that has finished.' }, host.access.adminSecret); // a run that went on may be another Designer

async function fill(versionId: string, linkToken: string, count: number, hours: number, moves: number): Promise<State> {
  const { adminSecret } = host.access;
  if (adminSecret) {
    const { monthlyTables } = await host.call('GET', 'status', undefined, adminSecret);
    await host.call('POST', 'limits', { monthlyTables: monthlyTables.limit + count }, adminSecret);
    say(`The monthly table limit is now ${monthlyTables.limit + count}. It was ${monthlyTables.limit}.`);
  } else {
    const { monthlyTablesRemaining: left } = await host.call('GET', `links/${linkToken}`);
    if (left < count) throw new Error(`This host can start only ${left} more tables this month, and the run needs ${count}.`);
  }
  const ids = await each(Array.from({ length: count }), AT_ONCE, async () => {
    const { tableId } = await host.table(linkToken, 2);
    return { tableId, seats: [await host.join(tableId, 'Ann'), await host.join(tableId, 'Ben')].map(({ seat, token }) => ({ seat, token })) };
  });
  const from = Date.now();
  const gapMs = (hours * HOUR) / moves;
  return {
    host: host.url, versionId, from, to: from + hours * HOUR, gapMs,
    // First visits are spread over one gap, so the tables never move in step.
    tables: ids.map((t, i) => ({ ...t, next: from + Math.random() * gapMs, open: i % 4 === 0, sent: [] })),
    counts: { visits: 0, dropped: 0, messages: 0, workMs: [], errors: [], openMs: 0 },
  };
}

let result: Record<string, unknown> = {};
const failed: string[] = [];
let stopping = false;
const tabs = new Map<Table, Player>();
let finished = false;
try {
  if (file && existsSync(file)) {
    state = JSON.parse(readFileSync(file, 'utf8'));
    if (state.host !== host.url) throw new Error(`${file} belongs to a run on ${state.host}.`);
    say(`Going on with ${state.tables.length} tables, ${((state.to - Date.now()) / HOUR).toFixed(1)} hours to go.`);
  } else {
    state = await begin();
    save(true);
    say(`${state.tables.length} tables, a move every ${(state.gapMs / HOUR).toPrecision(2)} hours at each, until ${new Date(state.to).toISOString()}.`);
  }
  const { counts, gapMs } = state;
  const stop = () => (stopping = true);
  process.once('SIGINT', stop).once('SIGTERM', stop);

  /** The player whose turn it is opens the table, moves, looks and leaves. */
  const visit = async (table: Table) => {
    counts.visits++;
    const opened = Date.now();
    // The log says whose turn it is without waking anybody: Hex's seats move in turn.
    const held = table.seats[table.sent.length % 2];
    const tab = tabs.get(table);
    const player = tab?.seat === held.seat ? tab : new Player(host, table.tableId, held).connect();
    try {
      const frame: Frame = await player.until('the table', (f) => !f.log.length || f.activeSeats.includes(held.seat) || !!f.outcome);
      if (frame.outcome) return void (table.over = true);
      const drop = Math.random() < DROP;
      player.play(frame.legalMoves[Math.floor(Math.random() * frame.legalMoves.length)], drop ? 200 + Math.random() * 1000 : undefined);
      const move = player.moves.at(-1)!;
      table.sent.push({ id: move.id, seat: move.seat, fromSeq: move.fromSeq });
      save(true); // the id first: a run that stops here must know what it sent
      counts.messages += drop ? 2 : 1;
      counts.dropped += Number(drop);
      await player.until('the move', (f) => f.seq > move.fromSeq);
      if (!drop && move.ms) counts.workMs.push(Math.round(move.ms));
      if (player !== tab) await Promise.race([wait(Math.min(LOOK_MS, gapMs / 4)), until(() => stopping)]);
    } finally {
      counts.errors.push(...player.errors.splice(0));
      if (player !== tab) {
        player.close();
        counts.openMs += Date.now() - opened;
      }
    }
  };
  const until = async (yes: () => boolean) => {
    while (!yes()) await wait(100);
  };

  const connected = Date.now();
  for (const t of state.tables) if (t.open) tabs.set(t, new Player(host, t.tableId, t.seats[0]).connect());
  const busy = new Set<Table>();
  let told = Date.now();
  while (Date.now() < state.to && !stopping) {
    for (const t of state.tables) {
      if (busy.size >= AT_ONCE * 5) break;
      if (t.over || busy.has(t) || t.next > Date.now()) continue;
      busy.add(t);
      void visit(t)
        .catch((e: Error) => counts.errors.push(e.message))
        .finally(() => {
          t.next = Date.now() + gapMs * (0.5 + Math.random());
          busy.delete(t);
          save();
        });
    }
    if (Date.now() - told > HOUR) {
      told = Date.now();
      say(`${new Date().toISOString()}  ${counts.visits} visits, ${counts.errors.length} errors, ${((state.to - told) / HOUR).toFixed(1)} hours to go`);
    }
    await wait(Math.min(250, gapMs / 50));
  }
  await until(() => !busy.size);
  counts.openMs += tabs.size * (Date.now() - connected);
  for (const p of tabs.values()) p.close();
  save(true);

  if (stopping && Date.now() < state.to) say(`Stopped. Start it again with --state ${values.state ?? '<file>'} to go on.`);
  else {
    finished = true;
    const lost = (await each(state.tables, AT_ONCE, async (t, i) => lostMoves(t.sent, await host.log(t.tableId)).map((m) => `table ${i}: ${m}`))).flat();
    const moves = state.tables.reduce((n, t) => n + t.sent.length, 0);
    const [workS, openS] = [counts.workMs.reduce((a, b) => a + b, 0) / 1000 / (counts.workMs.length || 1) * moves, counts.openMs / 1000];
    const cost = (seconds: number) => ({ gbSeconds: Number((seconds * GB).toFixed(1)), usd: Number((seconds * GB * USD_PER_GB_S).toFixed(4)) });
    result = {
      from: new Date(state.from).toISOString(), to: new Date().toISOString(), tables: state.tables.length, visits: counts.visits, moves, cutOff: counts.dropped,
      moveMs: { p50: percentile(counts.workMs, 0.5), p95: percentile(counts.workMs, 0.95) },
      socketHours: Number((openS / 3600).toFixed(2)),
      // Rooms only, and duration only: requests and rows written are billed apart.
      ifRoomsSleep: cost(workS),
      ifEachMessageKeepsARoomUp10s: cost(workS + (counts.messages + counts.visits) * LINGER_S),
      ifOpenSocketsKeepRoomsUp: cost(openS),
      lost, errors: counts.errors,
    };
    if (lost.length) failed.push(`${lost.length} lost or doubled moves`);
    if (counts.errors.length) failed.push(`${counts.errors.length} errors, the first: ${counts.errors[0]}`);
    if (!moves || !counts.dropped) failed.push('no move was made, or none was cut off, so the run proves nothing');
  }
} catch (e) {
  failed.push((e as Error).message);
} finally {
  for (const p of tabs.values()) p.close();
  if (finished) await withdraw(state!.versionId).catch((e: Error) => failed.push(`the game was not withdrawn: ${e.message}`));
  await target.close();
}
if (values.json) console.log(JSON.stringify({ ok: !failed.length, finished, failed, where: target.local ? 'this machine, not Cloudflare' : host.url, ...result }, null, 2));
else if (finished) {
  const r = result as any;
  const line = (what: string, c: { gbSeconds: number; usd: number }) => console.log(`  ${what.padEnd(44)} ${String(c.gbSeconds).padStart(12)} GB-s   US$${c.usd}`);
  console.log(`\n${r.tables} tables from ${r.from} to ${r.to}\n${r.moves} moves in ${r.visits} visits, ${r.cutOff} cut off, ${r.lost.length} lost. A move: p50 ${r.moveMs.p50} ms, p95 ${r.moveMs.p95} ms. ${r.socketHours} hours of open sockets.\n\nExpected duration of the MatchRoom objects over those hours:`);
  line('if rooms sleep between messages', r.ifRoomsSleep);
  line(`if each message keeps one up for ${LINGER_S} s`, r.ifEachMessageKeepsARoomUp10s);
  line('if an open socket keeps one up', r.ifOpenSocketsKeepRoomsUp);
  console.log(target.local ? '\nThis was a host on this machine: it proves the script, not the bill.' : "\nCompare them with the account's Durable Objects metrics for the same hours.");
}
if (failed.length) {
  console.error(`\nFailed: ${failed.join('; ')}`);
  process.exit(1);
}
// The host's side of a closed socket can take a while to answer; nothing is left to wait for.
process.exit(0);
