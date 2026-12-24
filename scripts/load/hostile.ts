// Spike S-1 (PRD §9): does a host contain rules that attack it? Publishes a game whose moves are attacks, makes each
// one while three Hearts tables play on the same host, asks the rules what they can reach, then replays those Hearts
// matches here: over 1,000 random moves must end in the same state on both machines. Withdraws both games afterwards.
//
// With no address it runs a host on this machine. It starts four tables, which count towards a host's month.
//
// Usage: npm run spike:hostile -- [--host https://host.example] [--json]     (BGC_TOKEN or ADMIN_SECRET in the environment)
import { resolve } from 'node:path';
import { parseArgs } from 'node:util';
import { createRng, hostOf, replay } from '@boardgamecommons/core';
import hearts from '../../packages/games/hearts/src/index.ts';
import { ATTACKS } from './hostile-game/src/index.ts';
import { Player, percentile } from './client.ts';
import { openHost } from './local-host.ts';

const { values } = parseArgs({ options: { host: { type: 'string' }, json: { type: 'boolean', default: false } } });
const MATCHES = 3;
const MIN_MOVES = 1000;
/** From sending an attack to being told it was stopped. The slowest holds a thread for about 100 ms. */
const STOPPED_MS = 5000;
const STOPPED = /(time|memory|stack) limit/;

const failed: string[] = [];
const say = (text: string) => values.json || console.log(text);
const target = await openHost(values.host, 'spike');
const { host } = target;
const run = Date.now().toString(36);
const published: string[] = [];
const players: Player[] = [];
let result: object = {};
try {
  const publish = async (dir: string, seats: number, id: string) => {
    const { versionId, linkToken } = await host.publish(resolve(import.meta.dirname, dir), { minSeats: seats, maxSeats: seats }, { id: `${id}-${run}` });
    published.push(versionId);
    return linkToken;
  };
  const sit = async (linkToken: string, seats: number, bots: number[]) => {
    const { tableId } = await host.table(linkToken, seats, bots);
    const seated: Player[] = [];
    for (let i = bots.length; i < seats; i++) seated.push(new Player(host, tableId, await host.join(tableId, `P${i}`)).connect());
    players.push(...seated);
    return { tableId, seated };
  };
  const hostile = await publish('hostile-game', 2, 'spike-hostile');
  const cards = await publish('../../packages/games/hearts', 4, 'spike-hearts');

  // The neighbours: random legal moves as fast as the host answers, to the end of each match.
  const neighbours = Array.from({ length: MATCHES }, async (_, i) => {
    const { tableId, seated } = await sit(cards, 4, []);
    const rng = createRng(`spike:${run}:${i}`);
    for (;;) {
      const frame = await seated[0].until('a frame', () => true);
      if (frame.outcome) break;
      const active = seated.find((p) => frame.activeSeats.includes(p.seat!))!;
      const { legalMoves } = await active.until('its turn', (f) => f.seq >= frame.seq);
      active.play(legalMoves[rng.int(legalMoves.length)]);
      const [move] = active.moves.slice(-1);
      await seated[0].until('the move', (f) => f.seq > frame.seq);
      await active.until('the answer', (f) => f.seq > move.fromSeq);
    }
    return { tableId, ms: seated.flatMap((p) => p.moves.flatMap((m) => m.ms ?? [])), errors: seated.flatMap((p) => p.errors) };
  });
  const settled = Promise.allSettled(neighbours);

  const { seated: [attacker] } = await sit(hostile, 2, [1]);
  await attacker.until('the first frame', () => true);
  attacker.play({ kind: 'ok' });
  await attacker.until('the attacks to arm', (f) => f.legalMoves.length > 1);
  const attacks: Record<string, { ms: number; stopped: string }> = {};
  for (const name of ATTACKS) {
    const told = attacker.errors.length;
    const { seq } = attacker.frame!;
    const t = performance.now();
    attacker.play({ kind: 'attack', name });
    while (attacker.errors.length === told && attacker.frame!.seq === seq && performance.now() - t < 30_000) await new Promise((r) => setTimeout(r, 2));
    const ms = Math.round(performance.now() - t);
    const stopped = attacker.errors[told] ?? 'not stopped';
    attacks[name] = { ms, stopped };
    if (!STOPPED.test(stopped)) failed.push(`${name}: ${stopped}`);
    else if (ms > STOPPED_MS) failed.push(`${name} took ${ms} ms to stop`);
    // The table it was made at still plays.
    attacker.pending = undefined;
    attacker.play({ kind: 'ok' });
    await attacker.until(`the table to play on after ${name}`, (f) => f.seq > seq && f.legalMoves.length > 0);
  }
  const { seq } = attacker.frame!;
  attacker.play({ kind: 'probe' });
  const { reached } = (await attacker.until('the probe', (f) => f.seq > seq)).view as { reached: string[] };
  if (reached.length) failed.push(`the rules reached ${reached.join(', ')}`);

  let moves = 0;
  const ms: number[] = [];
  for (const table of await settled) {
    if (table.status === 'rejected') {
      failed.push(`a neighbouring table stopped: ${(table.reason as Error).message}`);
      continue;
    }
    const { tableId, ms: took, errors } = table.value;
    ms.push(...took);
    failed.push(...errors.map((e) => `a neighbouring table was told "${e}"`));
    const match = await host.call('GET', `tables/${tableId}/replay`);
    moves += match.log.length;
    const { hash } = await replay(hostOf(hearts), match, match.log);
    if (hash !== match.finalHash) failed.push(`a match of ${match.log.length} moves ends in another state here`);
  }
  if (moves < MIN_MOVES) failed.push(`only ${moves} random moves were compared, under ${MIN_MOVES}`);
  result = { attacks, reached, movesCompared: moves, neighbourMoveMs: { p50: Math.round(percentile(ms, 0.5)), p95: Math.round(percentile(ms, 0.95)) } };
  for (const [name, a] of Object.entries(attacks)) say(`  ${name.padEnd(30)} ${String(a.ms).padStart(5)} ms  ${a.stopped}`);
  say(`\n${ATTACKS.length} attacks. The rules reached ${reached.length ? reached.join(', ') : 'nothing outside'}.`);
  say(`The tables beside them played ${moves} moves, p50 ${Math.round(percentile(ms, 0.5))} ms, p95 ${Math.round(percentile(ms, 0.95))} ms, and ${failed.some((f) => /another state/.test(f)) ? 'did NOT end' : 'ended'} in the same states here.`);
} catch (e) {
  failed.push((e as Error).message);
} finally {
  for (const p of players) p.close();
  for (const id of published) await host.call('POST', `versions/${encodeURIComponent(id)}/revoke`, { reason: 'A test that has finished.' }).catch((e: Error) => failed.push(`${id} was not withdrawn: ${e.message}`));
  await target.close();
}
if (values.json) console.log(JSON.stringify({ ok: !failed.length, failed, where: target.local ? 'this machine, not Cloudflare' : host.url, ...result }, null, 2));
else if (!failed.length) console.log(`Contained, on ${target.local ? 'this machine. Cloudflare is still to prove' : host.url}.`);
if (failed.length) {
  console.error(`\nFailed:\n- ${failed.join('\n- ')}`);
  process.exit(1);
}
// The host's side of a closed socket can take a while to answer; nothing is left to wait for.
process.exit(0);
