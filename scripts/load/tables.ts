// A busy evening on one host: 200 Hearts tables of four at once, with people who lose their connection halfway through a
// move, people on slow phones, bots, spectators, and everybody pointing at the table now and then. Fails on a lost or
// doubled move, a hidden card at another seat, or any error. It starts its own host on this machine and takes no address:
// never point load at a host other people use.
//
// The times are this machine's, with the players running on the same processor. They say nothing about Cloudflare's.
//
// Usage: npm run load -- [--tables 200] [--seconds 25] [--seed 1] [--json]
import { statfsSync } from 'node:fs';
import { availableParallelism, freemem, loadavg, tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { monitorEventLoopDelay } from 'node:perf_hooks';
import { parseArgs } from 'node:util';
import { createRng } from '@boardgamecommons/core';
import { HandAudit, lostMoves, strangeMoves } from './audit.ts';
import { Player, each, percentile, wait } from './client.ts';
import { localHost } from './local-host.ts';

const { values } = parseArgs({ options: { tables: { type: 'string', default: '200' }, seconds: { type: 'string', default: '25' }, seed: { type: 'string', default: '1' }, json: { type: 'boolean', default: false } } });
const TABLES = Number(values.tables);
const PLAY_MS = Number(values.seconds) * 1000;
if (!(Number.isInteger(TABLES) && TABLES > 0 && TABLES <= 500) || !(PLAY_MS > 0 && PLAY_MS <= 120_000)) throw new Error('Use 1 to 500 tables, for at most 120 seconds.');

const GB = 2 ** 30;
/** No heavy work below this much free disk (the shared machine's rule), nor on a machine that is already busy. */
const MIN_DISK = 4 * GB;
const MIN_MEMORY = GB;
/** The whole run, whatever happens. */
const CAP_MS = 180_000;
const THINK_MS = [1000, 3000];
/** How many moves lose the connection straight after they are sent, and for how long. */
const DROPS = 0.06;
const AWAY_MS = [200, 1500];
const ANSWER_MS = 20_000;
/** Voice notes: how often somebody on the host sends one, and how big it is. Five seconds of talk is about 15 KB, and thirty about 90. */
const NOTE_EVERY_MS = 250;
const NOTE_BYTES = 60_000;
/** How often a page sends a moving finger. One process passes on about 4,000 hands a second here before moves start to wait. */
const POINT_MS = 150;
/** Once everybody is seated. A four-core cloud machine takes about 50 ms; past this, moves are queueing. */
const MOVE_P95_MS = 500;

function refuseIfBusy() {
  const cores = availableParallelism();
  const { bavail, bsize } = statfsSync(tmpdir());
  const problem =
    loadavg()[0] > cores * 0.75 ? `this machine is busy: load ${loadavg()[0].toFixed(1)} on ${cores} cores`
    : bavail * bsize < MIN_DISK ? 'this machine has under 4 GB of free disk'
    : null;
  if (problem) throw new Error(`Not started: ${problem}.`);
}

refuseIfBusy();
const started = performance.now();
const clock = () => ((performance.now() - started) / 1000).toFixed(1);
const say = (text: string) => values.json || console.log(`${clock().padStart(6)} s  ${text}`);
const abort = (why: string) => (console.error(`Stopped: ${why}.`), process.exit(1));
setTimeout(() => abort(`the run passed ${CAP_MS / 1000} s`), CAP_MS).unref();

const local = await localHost();
const { host } = local;
const watch = setInterval(() => {
  // Linux counts its file cache as used, so ask for what a program could have.
  if (Math.max(freemem(), process.availableMemory()) < MIN_MEMORY) abort('under 1 GB of memory is left');
}, 1000);

type Table = { tableId: string; tokens: Map<string, string>; players: Player[]; audit: HandAudit; spectator?: Player };
const errors: string[] = [];
let report;
try {
  const { linkToken } = await host.publish(resolve(import.meta.dirname, '../../packages/games/hearts'), { minSeats: 4, maxSeats: 4 });
  // One browser id plays everyone here, so it may talk as much as they all would.
  await host.call('POST', 'limits', { monthlyTables: TABLES + 1, rates: { voice: { browser: 1000, address: 1000 } } }, host.access.adminSecret);
  // One bot table first, so the engine and the code are counted before any room is.
  await host.table(linkToken, 4, [0, 1, 2]);
  await wait(500);
  const memoryBefore = local.memory();
  say(`host up, Hearts published, ${Math.round(memoryBefore / 1e6)} MB`);

  const rng = createRng(`load:${values.seed}`);
  const between = ([a, b]: number[]) => a + rng.next() * (b - a);
  const times = { start: [] as number[], join: [] as number[] };
  const timed = async <T>(list: number[], job: Promise<T>) => {
    const t = performance.now();
    const got = await job;
    list.push(performance.now() - t);
    return got;
  };
  let playing = true;

  /** Thinks, then plays a random legal move, whenever it is this player's turn. */
  const person = (player: Player) => {
    let thinking = false;
    return () => {
      if (thinking || !playing || player.pending || !player.frame?.legalMoves.length) return;
      thinking = true;
      setTimeout(() => {
        thinking = false;
        const moves = player.frame!.legalMoves;
        if (!playing || player.pending || !moves.length) return;
        player.play(moves[rng.int(moves.length)], rng.next() < DROPS ? between(AWAY_MS) : undefined);
      }, between(THINK_MS));
    };
  };

  // Everyone turns up at about the same time: half the tables are four people, the rest have one or two bots.
  const tables: Table[] = await each(Array.from({ length: TABLES }, (_, i) => i), 25, async (i) => {
    const bots = i % 4 === 3 ? [2, 3] : i % 4 === 2 ? [3] : [];
    const { tableId } = await timed(times.start, host.table(linkToken, 4, bots, { visibility: 'private' }));
    const tokens = new Map<string, string>();
    const audit = new HandAudit(tokens);
    const players: Player[] = [];
    for (let n = 0; n < 4 - bots.length; n++) {
      const held = await timed(times.join, host.join(tableId, `P${n}`));
      tokens.set(held.seat, held.token);
      const player: Player = new Player(host, tableId, held, {
        slow: n === 1, // one phone on slow 4G at every table
        heard: (text, msg) => audit.heard(held.seat, text, msg.t === 'frame' ? msg.frame : undefined),
        onFrame: () => turn(),
      });
      const turn = person(player);
      players.push(player.connect());
    }
    const spectator = i % 10 === 0 ? new Player(host, tableId, null, { heard: (text, msg) => audit.heard(null, text, msg.t === 'frame' ? msg.frame : undefined) }).connect() : undefined;
    return { tableId, tokens, players, audit, spectator };
  });
  const people = tables.flatMap((t) => t.players);
  await Promise.all(people.map((p) => p.until('the first frame', () => true)));
  say(`${TABLES} tables open, ${people.length} people and ${TABLES * 4 - people.length} bots seated`);

  const lag = monitorEventLoopDelay({ resolution: 10 });
  lag.enable();
  const playedFrom = performance.now();
  const movesBefore = people.reduce((n, p) => n + p.moves.length, 0);
  let memoryPeak = local.memory();
  // Everybody points at the table for a second in every five, which is still more than people do.
  const pointing = people.map((p, i) => setInterval(() => {
    if ((performance.now() / 1000 + i * 1.7) % 5 >= 1) return;
    const a = performance.now() / 700 + i;
    p.point(Math.cos(a) / 2, Math.sin(a) / 2);
  }, POINT_MS));
  // A note from somebody every NOTE_EVERY_MS, fetched by everyone else at that table.
  const recording = new Uint8Array(NOTE_BYTES).fill(7);
  recording.set(new TextEncoder().encode('OggS'));
  const notes: Promise<void>[] = [];
  const noteMs: number[] = [];
  const talking = setInterval(() => {
    const n = notes.length;
    const { tableId, tokens } = tables[n % TABLES];
    const [speaker, ...others] = tokens.values();
    notes.push((async () => {
      const t = performance.now();
      await host.voice(tableId, speaker, `note-${n}`, recording);
      for (const token of others) if ((await host.voice(tableId, token, `note-${n}`)).length !== NOTE_BYTES) throw new Error('a recording came back changed');
      noteMs.push(performance.now() - t);
    })().catch((e: Error) => void errors.push(`table ${n % TABLES}: ${e.message}`)));
  }, NOTE_EVERY_MS);
  while (performance.now() - playedFrom < PLAY_MS) {
    await wait(1000);
    memoryPeak = Math.max(memoryPeak, local.memory());
  }
  playing = false;
  pointing.forEach(clearInterval);
  clearInterval(talking);
  lag.disable();
  const perSecond = (people.reduce((n, p) => n + p.moves.length, 0) - movesBefore) / ((performance.now() - playedFrom) / 1000);
  say('play stopped, waiting for the last answers');
  for (const end = performance.now() + ANSWER_MS; people.some((p) => p.pending) && performance.now() < end; ) await wait(50);

  await Promise.all(notes);

  const lost: string[] = [];
  const leaks: string[] = [];
  let compared = 0;
  await each(tables, 20, async ({ tableId, players, audit, spectator }, i) => {
    const log = await host.log(tableId);
    const sent = players.flatMap((p) => p.moves);
    lost.push(...[...lostMoves(sent, log), ...strangeMoves(sent, players.map((p) => p.seat!), log)].map((m) => `table ${i}: ${m}`));
    // Whoever reconnected must be looking at the same game as everybody else.
    await Promise.all([...players, ...(spectator ? [spectator] : [])].map((p) =>
      p.until(`${p.seat ?? 'a spectator'} to see seq ${log.at(-1)?.seq}`, (f) => f.seq === (log.at(-1)?.seq ?? 0), 5000).catch((e: Error) => errors.push(`table ${i}: ${e.message}`))));
    for (const p of players) {
      if (p.pending) errors.push(`table ${i}: ${p.seat}'s move was never answered`);
      errors.push(...p.errors.map((e) => `table ${i}: ${p.seat} was told "${e}"`));
    }
    leaks.push(...audit.finish().map((m) => `table ${i}: ${m}`));
    compared += audit.compared;
  });
  memoryPeak = Math.max(memoryPeak, local.memory());
  const moves = people.flatMap((p) => p.moves);
  const answered = (slow: boolean, seated: boolean) =>
    people.filter((p) => slowSeats.has(p) === slow).flatMap((p) => p.moves.filter((m) => !m.dropped && m.ms !== undefined && m.sentAt >= playedFrom === seated).map((m) => m.ms!));
  const slowSeats = new Set(tables.map((t) => t.players[1]));
  const stat = (list: number[]) => ({ p50: Math.round(percentile(list, 0.5)), p95: Math.round(percentile(list, 0.95)), count: list.length });
  // The worst waits by when the move was sent, so a queue left by the arrivals can be told from a host that can't keep up.
  const p95Every5s = Array.from({ length: Math.ceil(PLAY_MS / 5000) }, (_, i) =>
    stat(people.filter((p) => !slowSeats.has(p)).flatMap((p) => p.moves.filter((m) => !m.dropped && m.ms !== undefined && Math.floor((m.sentAt - playedFrom) / 5000) === i).map((m) => m.ms!))).p95);
  const files = local.roomFiles();
  report = {
    measured: 'on this machine, with the players on the same processor. Not a forecast for Cloudflare',
    cores: availableParallelism(),
    tables: TABLES,
    people: people.length,
    movesPerSecond: Math.round(perSecond),
    handsPerSecond: Math.round(people.reduce((n, p) => n + p.hands, 0) / (PLAY_MS / 1000)),
    moves: moves.length,
    dropped: moves.filter((m) => m.dropped).length,
    reconnects: people.reduce((n, p) => n + p.reconnects, 0),
    moveMs: stat(answered(false, true)),
    moveP95Every5sMs: p95Every5s,
    slowPhoneMoveMs: stat(answered(true, true)),
    moveWhileArrivingMs: stat(answered(false, false)),
    backAndAnsweredMs: stat(moves.filter((m) => m.dropped && m.ms !== undefined).map((m) => m.ms!)),
    voiceNoteMs: stat(noteMs),
    startTableMs: stat(times.start),
    joinMs: stat(times.join),
    playersLagMs: { p50: Math.round(lag.percentile(50) / 1e6), p95: Math.round(lag.percentile(95) / 1e6) },
    hostMemoryMB: { before: Math.round(memoryBefore / 1e6), peak: Math.round(memoryPeak / 1e6) },
    memoryPerRoomKB: Math.round((memoryPeak - memoryBefore) / TABLES / 1e3),
    storagePerRoomKB: Math.round(percentile(files, 0.5) / 1e3),
    handsCompared: compared,
    lost,
    leaks,
    errors,
    seconds: 0,
  };
  for (const p of [...people, ...tables.flatMap((t) => t.spectator ?? [])]) p.close();
} finally {
  clearInterval(watch);
  await local.close();
}
report.seconds = Math.round(Number(clock()));

const failed = [
  ...(report.lost.length ? [`${report.lost.length} lost or doubled moves`] : []),
  ...(report.leaks.length ? [`${report.leaks.length} leaks`] : []),
  ...(report.errors.length ? [`${report.errors.length} errors`] : []),
  ...(report.dropped && report.handsCompared ? [] : ['nobody lost a connection, or no hand was compared, so the run proves nothing']),
  ...(report.voiceNoteMs.count ? [] : ['no voice note arrived']),
  ...(report.handsPerSecond ? [] : ['nobody saw a hand move']),
  ...(!(report.moveMs.p95 <= MOVE_P95_MS) ? [`a move took ${report.moveMs.p95} ms at p95, over ${MOVE_P95_MS} ms`] : []),
];
if (values.json) console.log(JSON.stringify({ ok: !failed.length, failed, ...report }, null, 2));
else {
  const ms = (s: { p50: number; p95: number; count: number }) => `p50 ${s.p50} ms, p95 ${s.p95} ms (${s.count})`;
  console.log(`
${report.tables} tables, ${report.people} people, ${report.moves} moves, ${report.movesPerSecond} a second
  hands seen moving    ${report.handsPerSecond} a second
  a move               ${ms(report.moveMs)}
    p95 every 5 s      ${report.moveP95Every5sMs.join(', ')} ms
  a move, slow phone   ${ms(report.slowPhoneMoveMs)}
  a move, mid-arrival  ${ms(report.moveWhileArrivingMs)}, while the tables were still filling
  a move cut off       ${ms(report.backAndAnsweredMs)}, time away included
  a voice note         ${ms(report.voiceNoteMs)}, 1500 ms of it being written out
  start a table        ${ms(report.startTableMs)}
  take a seat          ${ms(report.joinMs)}
  memory               ${report.memoryPerRoomKB} KB a room at most; host ${report.hostMemoryMB.before} MB before, ${report.hostMemoryMB.peak} MB at its peak
  storage              ${report.storagePerRoomKB} KB a room
  the players' own lag p50 ${report.playersLagMs.p50} ms, p95 ${report.playersLagMs.p95} ms
  lost or doubled      ${report.lost.length} of ${report.moves}, with ${report.dropped} cut off and ${report.reconnects} reconnects
  leaks                ${report.leaks.length} in ${report.handsCompared} comparisons
  errors               ${report.errors.length}
  took                 ${report.seconds} s
Measured ${report.measured}.`);
  for (const line of [...report.lost, ...report.leaks, ...report.errors].slice(0, 20)) console.log(`  ${line}`);
}
if (failed.length) {
  console.error(`\nFailed: ${failed.join('; ')}`);
  process.exit(1);
}
