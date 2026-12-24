// C-2: actor bound to session; projectView on every outbound payload; seed server-secret;
// leak fuzzer finds zero secrets in raw frames; replay reproduces the final state hash.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import type { Game } from '../packages/core/src/types.ts';
import { GAMES, Seat, core, createTable, join, loadGame, push, root, withStack } from './lib.ts';

const seatsOf = (game: Game) => Array.from({ length: game.maxSeats }, (_, i) => `s${i}`);

for (const name of GAMES) {
  test(`${name}: fuzzed frames for every seat and spectators hold no secrets, replay hash matches`, async () => {
    const game = await loadGame(name);
    const { admit, describeProblem, hostOf } = await core();
    const host = hostOf(game);
    const seats = seatsOf(game);
    // Hex, Reversi and Draughts hide nothing.
    if (!['hex', 'reversi', 'draughts'].includes(name)) {
      const initial = await host.setup(seats, '0'.repeat(64));
      const secrets = await host.secrets!(initial, null);
      assert.ok(secrets.length > 0, `${name}.secretsFor never reported a secret, so the fuzzer checked nothing`);
    }
    const { problems } = await admit(host, seats, { matches: 20, moves: 400 });
    assert.deepEqual(problems.map(describeProblem), []);
  });
}

test('the fuzzer catches a new hand logged by the move that ends a hand (rule 3)', async () => {
  const game = (await import('./fixtures/leaky-deal/src/index.ts')).default as Game;
  const { admit, describeProblem, hostOf } = await core();
  const { problems } = await admit(hostOf(game), seatsOf(game), { matches: 1, moves: 2000 });
  assert.ok(
    problems.some((p) => p.kind === 'leak' && p.message.includes('depends on hidden randomness')),
    problems.map(describeProblem).join('\n') || 'no leak found',
  );
});

test('the fuzzer catches a leak that secretsFor does not declare (rule 2)', async () => {
  const game = (await import('./fixtures/leaky-liar/src/index.ts')).default as Game;
  const { admit, describeProblem, hostOf } = await core();
  const { problems } = await admit(hostOf(game), seatsOf(game), { matches: 1, moves: 50 });
  assert.ok(
    problems.some((p) => p.kind === 'leak' && p.message.includes('is private to')),
    problems.map(describeProblem).join('\n') || 'no leak found',
  );
});

test('the kernel binds the actor: a seat cannot move out of turn or as someone else', async () => {
  const game = await loadGame('hex');
  const { hostOf, startMatch, act } = await core();
  const host = hostOf(game);
  const rec = await startMatch(host, { version: 'hex@0.0.0+test', seats: ['s0', 's1'], bots: [], seed: 'f'.repeat(64) });
  const [active] = game.activeSeats(rec.state as any);
  const idle = active === 's0' ? 's1' : 's0';
  const move = game.getLegalMoves(rec.state as any, active)[0];
  assert.equal((await act(host, rec, idle, { kind: 'move', move })).ok, false);
  assert.equal((await act(host, rec, 'intruder', { kind: 'move', move })).ok, false);
});

test('raw WebSocket frames for one Hearts seat never carry another hand or the seed', async () => {
  await withStack(async (stack) => {
    const { linkToken } = await push(stack, `${root}/packages/games/hearts`);
    const { tableId } = await createTable(stack, linkToken, 4, [1, 2, 3]);
    const me = await join(stack, tableId, 'leaktest');
    const seat = new Seat(stack, tableId, me.token);
    let frame = await seat.connect();
    const ALL = ['C', 'D', 'H', 'S'].flatMap((s) => ['2', '3', '4', '5', '6', '7', '8', '9', '10', 'J', 'Q', 'K', 'A'].map((r) => r + s));
    const has = (text: string, card: string) => text.includes(`"${card}"`);
    // The current view may show only cards this seat held this hand or saw played this hand. A new log entry
    // may name only cards this seat has ever held or seen played: hand 1 checks the log in full, and later
    // hands still check every view. Events are taken from the raw text, not the parsed frame.
    let held = new Set<string>();
    let played = new Set<string>();
    const everKnown = new Set<string>();
    let logSeen = 0;
    const check = (parsed: any) => {
      const raw = parsed.frame as typeof frame;
      const freshEntries = parsed.logFromSeq !== undefined ? raw.log : raw.log.slice(logSeen);
      for (const entry of freshEntries)
        for (const ev of entry.events) {
          if (ev.type === 'hearts.deal') (held = new Set()), (played = new Set());
          if (ev.type === 'hearts.play' && typeof ev.card === 'string') played.add(ev.card), everKnown.add(ev.card);
        }
      for (const card of ALL) if (has(JSON.stringify((raw.view as any).hand ?? []), card)) held.add(card), everKnown.add(card);
      const current = JSON.stringify(raw.view) + JSON.stringify(raw.legalMoves);
      const fresh = JSON.stringify(freshEntries);
      for (const card of ALL) {
        if (has(current, card) && !held.has(card) && !played.has(card)) assert.fail(`${card} reached seat ${me.seat}'s view at seq ${raw.seq}`);
        if (has(fresh, card) && !everKnown.has(card)) assert.fail(`${card} reached seat ${me.seat}'s log at seq ${raw.seq}: ${fresh.slice(0, 300)}`);
      }
      logSeen = parsed.logFromSeq !== undefined ? logSeen + raw.log.length : raw.log.length;
    };
    // Every frame is checked, the ones that show a bot's move on the way included.
    let read = 0;
    for (let i = 0; i < 5000 && !frame.outcome; i++) {
      for (; read < seat.raw.length; read++) {
        const parsed = JSON.parse(seat.raw[read]);
        if (parsed.t === 'frame') check(parsed);
      }
      frame = seat.latestFrame()!;
      if (frame.outcome) break;
      if (frame.legalMoves.length) seat.send({ t: 'move', move: frame.legalMoves[0], clientMoveId: `leak-${i}` });
      await seat.next((m) => m.t === 'frame', 30_000);
    }
    assert.ok(frame.outcome, 'played the whole game');
    seat.close();
    // The seed is public only once the game is over; no frame sent before then may contain it.
    const replay = await fetch(`${stack.apiUrl}/api/v1/tables/${tableId}/replay`).then((r) => r.json());
    assert.match(replay.seed, /^[0-9a-f]{32,}$/);
    for (const text of seat.raw) assert.ok(!text.includes(replay.seed), 'the seed reached a client before the game ended');
  });
});
