// C-2: actor bound to session; projectView on every outbound payload; seed server-secret;
// leak fuzzer finds zero secrets in raw frames; replay reproduces the final state hash.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { GAMES, Seat, core, createTable, join, loadGame, push, root, withStack } from './lib.ts';

for (const name of GAMES) {
  test(`${name}: fuzzed frames for every seat and spectators hold no secrets, replay hash matches`, async () => {
    const game = await loadGame(name);
    const { hostOf, startMatch, act, frameFor, replay, stateHash, createRng } = await core();
    const host = hostOf(game);
    let sawSecret = false;
    for (let s = 0; s < 20; s++) {
      const seats = Array.from({ length: game.maxSeats }, (_, i) => `s${i}`);
      const seed = (s.toString(16).padStart(2, '0') + 'ab').repeat(16);
      const fuzz = createRng(`fuzz-${name}-${s}`);
      let rec = await startMatch(host, { version: `${name}@0.0.0+test`, seats, bots: [], seed });
      // The current view and legal moves are scanned against every current secret. A new log entry is
      // scanned once, against tokens hidden from the viewer both before and after its move: a card played in
      // hand 1 is public history even once it is dealt into a hand 2. Blind spot: a token revealed and
      // re-hidden by one move (the last card of a hand) is not checked in that move's events.
      let logSeen = 0;
      const before = new Map<string | null, Set<string>>();
      for (let step = 0; step < 400 && !game.outcome(rec.state as any); step++) {
        for (const viewer of [...seats, null]) {
          const frame = await frameFor(host, rec, viewer);
          const raw = JSON.stringify(frame);
          assert.ok(!raw.includes(seed), 'seed leaked into a frame');
          const secrets = game.secretsFor?.(rec.state as any, viewer) ?? [];
          if (secrets.length) sawSecret = true;
          const current = JSON.stringify({ view: frame.view, legalMoves: frame.legalMoves, activeSeats: frame.activeSeats, outcome: frame.outcome });
          const fresh = frame.log.slice(logSeen).map((e) => {
            const entry = rec.log.find((x) => x.seq === e.seq)!;
            return { events: JSON.stringify(e.events), exempt: entry.reveal ? JSON.stringify(entry.move) : '' };
          });
          const prior = before.get(viewer) ?? new Set(secrets);
          for (const secret of secrets) {
            const token = JSON.stringify(secret);
            assert.ok(!current.includes(token), `${name} leaked ${secret} to ${viewer} in its view at seq ${rec.seq}`);
            if (prior.has(secret))
              for (const e of fresh) assert.ok(!e.events.includes(token) || e.exempt.includes(token), `${name} leaked ${secret} to ${viewer} in the log at seq ${rec.seq}`);
          }
          before.set(viewer, new Set(secrets));
        }
        logSeen = rec.log.length;
        const seat = fuzz.shuffle(game.activeSeats(rec.state as any))[0];
        const moves = game.getLegalMoves(rec.state as any, seat);
        const res = await act(host, rec, seat, { kind: 'move', move: moves[fuzz.int(moves.length)] });
        assert.ok(res.ok, `legal move rejected: ${!res.ok && res.error}`);
        if (res.ok) rec = res.rec;
      }
      const again = await replay(host, { version: rec.version, seats: rec.seats, bots: rec.bots, seed: rec.seed }, rec.log);
      assert.equal(again.hash, stateHash(rec.state));
    }
    if (name !== 'hex') assert.ok(sawSecret, `${name}.secretsFor never reported a secret, so the fuzzer checked nothing`);
  });
}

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
