// C-2: actor bound to session; projectView on every outbound payload; seed server-secret;
// leak fuzzer finds zero secrets in raw frames; replay reproduces the final state hash.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import type { Game, GameEvent, Json } from '../packages/core/src/types.ts';
import { GAMES, Seat, core, createTable, join, loadGame, push, root, withStack } from './lib.ts';

/** Every string leaf of a JSON value, keyed by its path. */
const leaves = (v: unknown, path = '', out = new Map<string, string>()) => {
  if (typeof v === 'string') out.set(path, v);
  else if (v && typeof v === 'object') for (const [k, x] of Object.entries(v)) leaves(x, `${path}/${k}`, out);
  return out;
};
const strings = (v: unknown) => new Set(leaves(v).values());
const visible = (events: GameEvent[], seat: string | null) => events.filter((e) => !e.visibleTo || (seat !== null && e.visibleTo.includes(seat)));

/**
 * Fuzzes `game` with random legal moves and returns every leak found. Three rules:
 * 1. Declared: no token the game's secretsFor lists for a viewer reaches that viewer's view, legal moves or
 *    new log entries (a log entry is checked against secrets hidden before the move or newly created on it,
 *    skipping tokens already visible to that viewer in the prior frame, since a card played in hand 1 is
 *    public history once it is dealt into hand 2).
 * 2. Projected, so a game cannot pass by under-declaring: a raw-state token that seat w's view shows and that
 *    neither viewer v's view nor the spectator view shows is private to w, and must be in secretsFor(v). And a
 *    token private to w that the game hides from anyone must not show in a second seat's view as well.
 * 3. Counterfactual, so a move that reveals and re-hides (the last card of a hand) is still checked: each move is
 *    applied again under another move seed; any string in v's visible events that changes with the seed is hidden
 *    randomness, and must be in v's own view of the result (v's new hand), or it leaked.
 * Blind spot: a game that shows a token to every seat and every spectator has made it public; no rule can tell
 * that from intent.
 */
async function leaks(game: Game, seeds: number, maxSteps = 400) {
  const { hostOf, startMatch, act, frameFor, replay, stateHash, createRng } = await core();
  const host = hostOf(game);
  const found: string[] = [];
  let sawSecret = false;
  for (let s = 0; s < seeds && found.length < 5; s++) {
    const seats = Array.from({ length: game.maxSeats }, (_, i) => `s${i}`);
    const seed = (s.toString(16).padStart(2, '0') + 'ab').repeat(16);
    const fuzz = createRng(`fuzz-${game.id}-${s}`);
    let rec = await startMatch(host, { version: `${game.id}@0.0.0+test`, seats, bots: [], seed });
    let logSeen = 0;
    const before = new Map<string | null, Set<string>>();
    const visibleBefore = new Map<string | null, Set<string>>();
    let alt: { events: GameEvent[] } | null = null;
    for (let step = 0; step < maxSteps && !game.outcome(rec.state as any); step++) {
      const frames = new Map<string | null, Awaited<ReturnType<typeof frameFor>>>();
      for (const viewer of [...seats, null]) frames.set(viewer, await frameFor(host, rec, viewer));
      const stateTokens = strings(rec.state);
      const spectator = strings(frames.get(null)!.view);
      const hiddenFromSomeone = new Set([...seats, null].flatMap((v) => game.secretsFor?.(rec.state as any, v) ?? []));
      for (const viewer of [...seats, null]) {
        const frame = frames.get(viewer)!;
        if (JSON.stringify(frame).includes(seed)) found.push(`the seed reached ${viewer} at seq ${rec.seq}`);
        const secrets = game.secretsFor?.(rec.state as any, viewer) ?? [];
        if (secrets.length) sawSecret = true;
        const visibleState = { view: frame.view, legalMoves: frame.legalMoves, activeSeats: frame.activeSeats, outcome: frame.outcome };
        const current = JSON.stringify(visibleState);
        const fresh = frame.log.slice(logSeen).map((e) => {
          const entry = rec.log.find((x) => x.seq === e.seq)!;
          return { events: JSON.stringify(e.events), exempt: entry.reveal ? JSON.stringify(entry.move) : '' };
        });
        const prior = before.get(viewer) ?? new Set(secrets);
        const seen = visibleBefore.get(viewer) ?? new Set<string>();
        for (const secret of secrets) {
          const token = JSON.stringify(secret);
          if (current.includes(token)) found.push(`rule 1: ${secret} reached ${viewer}'s view at seq ${rec.seq}`);
          else if ((prior.has(secret) || !seen.has(secret)) && fresh.some((e) => e.events.includes(token) && !e.exempt.includes(token))) found.push(`rule 1: ${secret} reached ${viewer}'s log at seq ${rec.seq}`);
        }
        before.set(viewer, new Set(secrets));
        visibleBefore.set(viewer, strings(visibleState));
        const mine = strings(frame.view);
        const declared = new Set(secrets);
        for (const w of seats) {
          if (w === viewer) continue;
          for (const t of strings(frames.get(w)!.view))
            if (stateTokens.has(t) && !mine.has(t) && !spectator.has(t) && !declared.has(t)) {
              found.push(`rule 2: ${t} is private to ${w}'s view but secretsFor(${viewer}) does not list it, at seq ${rec.seq}`);
              break;
            } else if (viewer !== null && stateTokens.has(t) && mine.has(t) && !spectator.has(t) && hiddenFromSomeone.has(t)) {
              // The game hides t from some viewer, yet two seats see it privately: one of them should not.
              found.push(`rule 2: ${t} is private to ${w}'s view and the game hides it, yet ${viewer} sees it too, at seq ${rec.seq}`);
              break;
            }
        }
        if (alt && rec.log.length) {
          const real = leaves(visible(rec.log.at(-1)!.events, viewer));
          const other = leaves(visible(alt.events, viewer));
          for (const [p, v] of real) if (other.get(p) !== v && !mine.has(v)) found.push(`rule 3: ${v} at ${p} in seq ${rec.seq}'s events depends on hidden randomness and reached ${viewer}, whose view does not show it`);
        }
      }
      logSeen = rec.log.length;
      const seat = fuzz.shuffle(game.activeSeats(rec.state as any))[0];
      const moves = game.getLegalMoves(rec.state as any, seat);
      const move = moves[fuzz.int(moves.length)] as Json;
      const other = await host.apply(rec.state, seat, move, `${seed}:counterfactual:${rec.seq + 1}`);
      const res = await act(host, rec, seat, { kind: 'move', move });
      if (!res.ok) throw new Error(`legal move rejected: ${res.error}`);
      alt = other.ok ? other : null;
      rec = res.rec;
    }
    const again = await replay(host, { version: rec.version, seats: rec.seats, bots: rec.bots, seed: rec.seed }, rec.log);
    assert.equal(again.hash, stateHash(rec.state), `${game.id}: replay gave a different final state`);
  }
  return { found, sawSecret };
}

for (const name of GAMES) {
  test(`${name}: fuzzed frames for every seat and spectators hold no secrets, replay hash matches`, async () => {
    const { found, sawSecret } = await leaks(await loadGame(name), 20);
    assert.deepEqual(found, []);
    if (name !== 'hex') assert.ok(sawSecret, `${name}.secretsFor never reported a secret, so the fuzzer checked nothing`);
  });
}

test('the fuzzer catches a new hand logged by the move that ends a hand (rule 3)', async () => {
  const game = (await import('./fixtures/leaky-deal/src/index.ts')).default as Game;
  const { found } = await leaks(game, 1, 2000);
  assert.ok(found.some((f) => f.startsWith('rule 3')), found.join('\n') || 'no leak found');
});

test('the fuzzer catches a leak that secretsFor does not declare (rule 2)', async () => {
  const game = (await import('./fixtures/leaky-liar/src/index.ts')).default as Game;
  const { found } = await leaks(game, 1, 50);
  assert.ok(found.some((f) => f.startsWith('rule 2')), found.join('\n') || 'no leak found');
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
    for (let i = 0; i < 800 && !frame.outcome; i++) {
      const raw = JSON.parse(seat.raw.at(-1)!).frame as typeof frame;
      for (const entry of raw.log.slice(logSeen))
        for (const ev of entry.events) {
          if (ev.type === 'hearts.deal') (held = new Set()), (played = new Set());
          if (ev.type === 'hearts.play' && typeof ev.card === 'string') played.add(ev.card), everKnown.add(ev.card);
        }
      for (const card of ALL) if (has(JSON.stringify((raw.view as any).hand ?? []), card)) held.add(card), everKnown.add(card);
      const current = JSON.stringify(raw.view) + JSON.stringify(raw.legalMoves);
      const fresh = JSON.stringify(raw.log.slice(logSeen));
      for (const card of ALL) {
        if (has(current, card) && !held.has(card) && !played.has(card)) assert.fail(`${card} reached seat ${me.seat}'s view at seq ${raw.seq}`);
        if (has(fresh, card) && !everKnown.has(card)) assert.fail(`${card} reached seat ${me.seat}'s log at seq ${raw.seq}: ${fresh.slice(0, 300)}`);
      }
      logSeen = raw.log.length;
      if (frame.activeSeats.includes(me.seat) && frame.legalMoves.length) seat.send({ t: 'move', move: frame.legalMoves[0], clientMoveId: `leak-${i}` });
      frame = ((await seat.next((m) => m.t === 'frame' && m.frame.seq > frame.seq, 30_000)) as any).frame;
    }
    assert.ok(frame.outcome, 'played the whole game');
    seat.close();
    // The seed is public only once the game is over; no frame sent before then may contain it.
    const replay = await fetch(`${stack.apiUrl}/api/v1/tables/${tableId}/replay`).then((r) => r.json());
    assert.match(replay.seed, /^[0-9a-f]{32,}$/);
    for (const text of seat.raw) assert.ok(!text.includes(replay.seed), 'the seed reached a client before the game ended');
  });
});
