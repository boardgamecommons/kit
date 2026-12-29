import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  act, admit, botMove, callGame, frameFor, frameFromView, hostOf, playBots, playBotsWithStatus,
  replay, startMatch, stateHash, type BotDifficulty, type Game, type GameHost, type Json, type SeatId,
} from '../src/index.ts';

// A counting race: seats alternate; "draw" reveals a hidden number to the mover; first to 5 points wins.
type S = { turn: number; seats: string[]; points: Record<string, number>; hidden: Record<string, number> };
type M = { kind: 'step' } | { kind: 'draw' };
const race: Game<S, M, any> = {
  id: 'race',
  name: 'Race',
  minSeats: 2,
  maxSeats: 2,
  setup: ({ seats }) => ({ turn: 0, seats: [...seats], points: { s0: 0, s1: 0 }, hidden: {} }),
  activeSeats: (s) => (Object.values(s.points).some((p) => p >= 5) ? [] : [s.seats[s.turn % 2]]),
  getLegalMoves: () => [{ kind: 'step' }, { kind: 'draw' }],
  applyMove(s, seat, m, rng) {
    if (m?.kind === 'step') return { ok: true, state: { ...s, turn: s.turn + 1, points: { ...s.points, [seat]: s.points[seat] + 1 } }, events: [{ type: 'stepped', seat }] };
    if (m?.kind === 'draw') return { ok: true, reveal: true, state: { ...s, turn: s.turn + 1, hidden: { ...s.hidden, [seat]: rng.int(100) } }, events: [{ type: 'drew', seat }, { type: 'drew-value', visibleTo: [seat], value: 1 }] };
    return { ok: false, error: 'Choose step or draw.' };
  },
  projectView: (s, seat) => ({ points: s.points, mine: seat ? (s.hidden[seat] ?? null) : null }),
  computeBotMove: () => ({ kind: 'step' }),
  handleAbandon: (s) => s,
  outcome: (s) => (Object.values(s.points).some((p) => p >= 5) ? { winners: Object.keys(s.points).filter((k) => s.points[k] >= 5) } : null),
};
const host = hostOf(race as unknown as Game);
const init = { version: 'race@0.0.0+t', seats: ['s0', 's1'], bots: [] as string[], seed: 'a'.repeat(64) };

test('moves are bound to the active seat, deduplicated by clientMoveId, and explained when illegal', async () => {
  let rec = await startMatch(host, init);
  assert.deepEqual(await act(host, rec, 's1', { kind: 'move', move: { kind: 'step' } }), { ok: false, error: 'It is not your turn yet.' });
  assert.deepEqual(await act(host, rec, 'x', { kind: 'move', move: { kind: 'step' } }), { ok: false, error: 'You are not seated at this table.' });
  assert.deepEqual(await act(host, rec, 's0', { kind: 'move', move: { kind: 'fly' } }), { ok: false, error: 'Choose step or draw.' });
  const r = await act(host, rec, 's0', { kind: 'move', move: { kind: 'step' }, clientMoveId: 'a' });
  assert.ok(r.ok);
  rec = r.rec;
  const dup = await act(host, rec, 's0', { kind: 'move', move: { kind: 'step' }, clientMoveId: 'a' });
  assert.ok(dup.ok && dup.duplicate && dup.rec.seq === 1);
});

test('undo works until a reveal, and frames hide other seats events and the seed', async () => {
  let rec = await startMatch(host, init);
  const before = stateHash(rec.state);
  rec = ((await act(host, rec, 's0', { kind: 'move', move: { kind: 'step' } })) as any).rec;
  assert.equal((await frameFor(host, rec, 's0')).canUndo, true);
  assert.equal((await frameFor(host, rec, 's1')).canUndo, false);
  rec = ((await act(host, rec, 's0', { kind: 'undo' })) as any).rec;
  assert.equal(stateHash(rec.state), before);
  assert.equal(rec.seq, 0);
  rec = ((await act(host, rec, 's0', { kind: 'move', move: { kind: 'draw' } })) as any).rec;
  assert.equal(rec.revealBarrierSeq, 1);
  const refused = await act(host, rec, 's0', { kind: 'undo' });
  assert.equal(refused.ok, false);
  const other = await frameFor(host, rec, 's1');
  assert.ok(!JSON.stringify(other).includes('drew-value'));
  assert.ok(JSON.stringify(await frameFor(host, rec, 's0')).includes('drew-value'));
  assert.ok(!JSON.stringify(other).includes(init.seed));
});

test('frameFor logAfterSeq returns only unseen entries while preserving per-seat visibility', async () => {
  let rec = await startMatch(host, init);
  rec = ((await act(host, rec, 's0', { kind: 'move', move: { kind: 'step' } })) as any).rec;
  rec = ((await act(host, rec, 's1', { kind: 'move', move: { kind: 'draw' } })) as any).rec;
  rec = ((await act(host, rec, 's0', { kind: 'move', move: { kind: 'step' } })) as any).rec;

  const fullS0 = await frameFor(host, rec, 's0');
  const fullS1 = await frameFor(host, rec, 's1');
  assert.deepEqual(fullS0.log.map((e) => e.seq), [1, 2, 3]);
  assert.deepEqual(fullS1.log.map((e) => e.seq), [1, 2, 3]);

  const deltaS1 = await frameFor(host, rec, 's1', { logAfterSeq: 1 });
  assert.equal(deltaS1.seq, 3);
  assert.deepEqual(deltaS1.log.map((e) => e.seq), [2, 3]);
  assert.ok(deltaS1.log[0].events.some((ev) => ev.type === 'drew-value'), 'owner sees private event in delta');

  const deltaS0 = await frameFor(host, rec, 's0', { logAfterSeq: 1 });
  assert.deepEqual(deltaS0.log.map((e) => e.seq), [2, 3]);
  assert.ok(!deltaS0.log[0].events.some((ev) => ev.type === 'drew-value'), 'other seat never sees private event in delta');

  const deltaSpectator = await frameFor(host, rec, null, { logAfterSeq: 1 });
  assert.deepEqual(deltaSpectator.log.map((e) => e.seq), [2, 3]);
  assert.ok(!deltaSpectator.log[0].events.some((ev) => ev.type === 'drew-value'), 'spectator never sees private event in delta');

  const emptyDelta = await frameFor(host, rec, 's0', { logAfterSeq: 3 });
  assert.equal(emptyDelta.seq, 3);
  assert.deepEqual(emptyDelta.log, []);
});

test('bots play to the end and replay reproduces the final hash', async () => {
  const rec = await playBots(host, await startMatch(host, { ...init, bots: ['s0', 's1'] }));
  assert.ok(race.outcome(rec.state as any));
  assert.equal((await replay(host, rec, rec.log)).hash, stateHash(rec.state));
  assert.equal((await act(host, rec, 's0', { kind: 'move', move: { kind: 'step' } })).ok, false);
});

test('undo is rejected after a match outcome while winning clientMoveId deduplication and mid-game undo still work', async () => {
  let rec = await startMatch(host, init);
  // Mid-game non-revealing move still undoes cleanly even though the turn has passed to s1.
  const first = await act(host, rec, 's0', { kind: 'move', move: { kind: 'step' } });
  assert.ok(first.ok);
  assert.deepEqual((await host.status(first.rec.state)).activeSeats, ['s1']);
  const undone = await act(host, first.rec, 's0', { kind: 'undo' });
  assert.ok(undone.ok);
  assert.equal(undone.rec.seq, 0);

  // Play to a non-revealing win for s0 (9 alternating step moves: s0 reaches 5 points).
  for (let i = 0; i < 8; i++) {
    const seat = i % 2 === 0 ? 's0' : 's1';
    const step = await act(host, rec, seat, { kind: 'move', move: { kind: 'step' } });
    assert.ok(step.ok);
    rec = step.rec;
  }
  const win = await act(host, rec, 's0', { kind: 'move', move: { kind: 'step' }, clientMoveId: 'win-1' });
  assert.ok(win.ok);
  rec = win.rec;

  const frame = await frameFor(host, rec, 's0');
  assert.deepEqual(frame.outcome, { winners: ['s0'] });
  assert.equal(frame.canUndo, false);

  const undoAfterOutcome = await act(host, rec, 's0', { kind: 'undo' });
  assert.equal(undoAfterOutcome.ok, false);

  const dupWin = await act(host, rec, 's0', { kind: 'move', move: { kind: 'step' }, clientMoveId: 'win-1' });
  assert.ok(dupWin.ok && dupWin.duplicate && dupWin.rec.seq === rec.seq);
});

test('Host protocol v1: the newest common version is agreed, and a side naming none speaks v1', async () => {
  const { agreeProtocol } = await import('../src/index.ts');
  assert.equal(agreeProtocol([1], undefined), 1, 'a shell from before the handshake sends no versions');
  assert.equal(agreeProtocol([1], [1, 2]), 1);
  assert.equal(agreeProtocol([1, 2], [1, 2]), 2);
  assert.equal(agreeProtocol([1], [2]), null, 'no common version: the shell shows "needs an update"');
});

test('licenceProblem allows ADR 0006 (c) licences and names the first one outside it', async () => {
  const { licenceProblem } = await import('../src/index.ts');
  assert.equal(licenceProblem({ licence: 'MIT', assetLicences: ['CC0-1.0', 'CC-BY-NC-SA-4.0', 'OFL-1.1', 'LicenseRef-public-domain'] }), null);
  assert.match(licenceProblem({ assetLicences: ['CC0-1.0'] })!, /"licence"/);
  assert.match(licenceProblem({ licence: 'MIT' })!, /"assetLicences"/);
  assert.match(licenceProblem({ licence: 'MIT', assetLicences: ['CC0-1.0', 'All rights reserved'] })!, /"All rights reserved"/);
  assert.match(licenceProblem({ licence: 'MIT OR GPL-3.0-only', assetLicences: ['CC0-1.0'] })!, /"licence"/);
});

test('callGame runs activeSeats once in view and validates moves structurally in apply', () => {
  let activeSeatCalls = 0;
  const trackedGame: Game<S, { kind: string; n?: number; extra?: { a: number; b: number } }, any> = {
    ...race,
    activeSeats(s) {
      activeSeatCalls++;
      return race.activeSeats(s);
    },
    getLegalMoves: () => Array.from({ length: 10 }, (_, n) => ({ kind: 'step', n, extra: { a: n, b: n + 1 } })),
    applyMove: (s, seat) => ({ ok: true, state: { ...s, turn: s.turn + 1 }, events: [{ type: 'stepped', seat }] }),
  };
  const state = callGame(trackedGame as unknown as Game, 'setup', { seats: ['s0', 's1'], rngSeed: 'seed' });

  activeSeatCalls = 0;
  const seatView = callGame(trackedGame as unknown as Game, 'view', { state, seat: 's0' }) as any;
  assert.equal(activeSeatCalls, 1, 'view for active seat calls activeSeats once');
  assert.equal(seatView.legalMoves.length, 10);

  activeSeatCalls = 0;
  const specView = callGame(trackedGame as unknown as Game, 'view', { state, seat: null }) as any;
  assert.equal(activeSeatCalls, 1, 'view for spectator calls activeSeats once');
  assert.deepEqual(specView.legalMoves, []);

  // Reordered keys and undefined properties must match the legal move structurally.
  const reorderedMove = { extra: { b: 10, a: 9, ignored: undefined }, n: 9, kind: 'step', unused: undefined };
  const applied = callGame(trackedGame as unknown as Game, 'apply', { state, seat: 's0', move: reorderedMove, rngSeed: 'seed:1' }) as any;
  assert.equal(applied.ok, true);
  assert.equal(applied.legal, true);

  // Mismatched nested values must be rejected as illegal.
  const illegal = callGame(trackedGame as unknown as Game, 'apply', {
    state,
    seat: 's0',
    move: { kind: 'step', n: 9, extra: { a: 9, b: 99 } },
    rngSeed: 'seed:1',
  }) as any;
  assert.equal(illegal.ok, false);
  assert.equal(illegal.legal, false);
});

test('instrumented GameHost sees zero same-state duplicate status/view calls across act, playBots, frameFromView, and admit', async () => {
  const createInstrumented = (base: GameHost) => {
    let seenStatus = new Set<string>();
    let seenView = new Set<string>();
    let statusDups = 0;
    let viewDups = 0;
    const reset = () => {
      seenStatus = new Set<string>();
      seenView = new Set<string>();
      statusDups = 0;
      viewDups = 0;
    };
    const instrumented: GameHost = {
      ...base,
      setup(seats, rngSeed, options) {
        seenStatus = new Set<string>();
        seenView = new Set<string>();
        return base.setup(seats, rngSeed, options);
      },
      status(state) {
        const h = stateHash(state);
        if (seenStatus.has(h)) statusDups++;
        else seenStatus.add(h);
        return base.status(state);
      },
      view(state, seat) {
        const k = `${stateHash(state)}:${seat ?? 'null'}`;
        if (seenView.has(k)) viewDups++;
        else seenView.add(k);
        return base.view(state, seat);
      },
    };
    return { host: instrumented, reset, dups: () => ({ statusDups, viewDups }) };
  };

  const tracked = createInstrumented(hostOf(race as unknown as Game));

  // 1. Multi-bot chain via playBots & playBotsWithStatus
  tracked.reset();
  const botStart = await startMatch(tracked.host, { ...init, bots: ['s0', 's1'] });
  const { rec: botEnd, status: finalStatus } = await playBotsWithStatus(tracked.host, botStart);
  assert.ok(finalStatus.outcome);
  assert.deepEqual(tracked.dups(), { statusDups: 0, viewDups: 0 });

  // 2. Single human move with pre-fetched Status + validation order preserved
  tracked.reset();
  const start = await startMatch(tracked.host, init);
  const s0 = await tracked.host.status(start.state);
  assert.deepEqual(await act(tracked.host, start, 'x', { kind: 'move', move: { kind: 'step' } }, [], s0), { ok: false, error: 'You are not seated at this table.' });
  assert.deepEqual(await act(tracked.host, start, 's1', { kind: 'move', move: { kind: 'step' } }, [], s0), { ok: false, error: 'It is not your turn yet.' });
  const moved = await act(tracked.host, start, 's0', { kind: 'move', move: { kind: 'step' }, clientMoveId: 'dup-check' }, [], s0);
  assert.ok(moved.ok);
  const dup = await act(tracked.host, moved.rec, 's0', { kind: 'move', move: { kind: 'step' }, clientMoveId: 'dup-check' });
  assert.ok(dup.ok && dup.duplicate);
  assert.deepEqual(tracked.dups(), { statusDups: 0, viewDups: 0 });

  // 3. frameFromView matches frameFor without extra host.view calls
  tracked.reset();
  const rawView = await tracked.host.view(start.state, null);
  const fromView = frameFromView(start, null, rawView);
  assert.deepEqual(fromView, await frameFor(hostOf(race as unknown as Game), start, null));
  assert.deepEqual(tracked.dups(), { statusDups: 0, viewDups: 0 });

  // 4. admit makes zero per-match duplicate status or view calls
  tracked.reset();
  const admitted = await admit(tracked.host, ['s0', 's1'], { matches: 2, moves: 20 });
  assert.deepEqual(admitted.problems, []);
  assert.deepEqual(tracked.dups(), { statusDups: 0, viewDups: 0 });
});

test('frameFor attaches optional turnDeadlineMs and serverNowMs only when provided', async () => {
  const { frameFor, hostOf, startMatch } = await import('../src/index.ts');
  const host = hostOf({
    id: 'clock-test',
    name: 'Clock Test',
    minSeats: 2,
    maxSeats: 2,
    setup: () => ({ turn: 0 }),
    activeSeats: () => ['s0'],
    getLegalMoves: () => ['pass'],
    applyMove: (s) => ({ ok: true, state: s, events: [] }),
    projectView: (s) => s,
    computeBotMove: () => 'pass',
    handleAbandon: (s) => s,
    outcome: () => null,
  });
  const rec = await startMatch(host, { version: 'clock-test@1.0.0', seats: ['s0', 's1'], bots: [], seed: '00' });
  const untimed = await frameFor(host, rec, 's0');
  assert.equal('turnDeadlineMs' in untimed, false);
  assert.equal('serverNowMs' in untimed, false);

  const timed = await frameFor(host, rec, 's0', { turnDeadlineMs: 1_700_000_060_000, serverNowMs: 1_700_000_000_000 });
  assert.equal(timed.turnDeadlineMs, 1_700_000_060_000);
  assert.equal(timed.serverNowMs, 1_700_000_000_000);
});

test('turnSecondsFor and phaseKey surface on Status and omit cleanly when undefined', async () => {
  const baseRec = await startMatch(host, init);
  const baseStatus = await host.status(baseRec.state);
  assert.equal('turnSeconds' in baseStatus, false);
  assert.equal('phaseKey' in baseStatus, false);

  type PS = { phase: 'vote' | 'discuss' | 'bad'; round: number };
  const phased: Game<PS, string, PS> = {
    id: 'phased',
    name: 'Phased',
    minSeats: 2,
    maxSeats: 2,
    setup: () => ({ phase: 'vote', round: 1 }),
    activeSeats: () => ['s0', 's1'],
    getLegalMoves: () => ['ok'],
    applyMove: (s) => ({ ok: true, state: { ...s, phase: 'discuss' }, events: [] }),
    projectView: (s) => s,
    computeBotMove: () => 'ok',
    handleAbandon: (s) => s,
    outcome: () => null,
    turnSecondsFor: (s) => (s.phase === 'vote' ? 15 : s.phase === 'discuss' ? null : -5),
    phaseKey: (s) => `${s.phase}:${s.round}`,
  };
  const phasedHost = hostOf(phased as unknown as Game);
  const voteStatus = await phasedHost.status({ phase: 'vote', round: 1 });
  assert.equal(voteStatus.turnSeconds, 15);
  assert.equal(voteStatus.phaseKey, 'vote:1');

  const discussStatus = await phasedHost.status({ phase: 'discuss', round: 1 });
  assert.equal(discussStatus.turnSeconds, null);
  assert.equal(discussStatus.phaseKey, 'discuss:1');

  await assert.rejects(() => phasedHost.status({ phase: 'bad', round: 1 }), /turnSecondsFor/);
});

test('abandon invokes handleAbandon, logs an abandon entry, blocks undo, exposes timedOutSeats, and replays to the exact hash', async () => {
  type AS = { turn: number; seats: string[]; points: Record<string, number>; abandoned: string[] };
  const game: Game<AS, 'step', AS> = {
    id: 'abandon-race',
    name: 'Abandon Race',
    minSeats: 2,
    maxSeats: 2,
    setup: ({ seats }) => ({ turn: 0, seats: [...seats], points: { s0: 0, s1: 0 }, abandoned: [] }),
    activeSeats: (s) => (Object.values(s.points).some((p) => p >= 3) ? [] : [s.seats[s.turn % 2]]),
    getLegalMoves: () => ['step'],
    applyMove: (s, seat) => ({
      ok: true,
      state: { ...s, turn: s.turn + 1, points: { ...s.points, [seat]: s.points[seat] + 1 } },
      events: [{ type: 'stepped', seat }],
    }),
    projectView: (s) => s,
    computeBotMove: () => 'step',
    handleAbandon: (s, seat) => ({ ...s, abandoned: [...s.abandoned, seat] }),
    outcome: (s) => (Object.values(s.points).some((p) => p >= 3) ? { winners: Object.keys(s.points).filter((k) => s.points[k] >= 3) } : null),
  };
  const h = hostOf(game as unknown as Game);
  let rec = await startMatch(h, { ...init, version: 'abandon-race@0.0.0+t' });
  const m1 = await act(h, rec, 's0', { kind: 'move', move: 'step' });
  assert.ok(m1.ok);
  rec = m1.rec;

  // s0 abandons even though it is currently s1's turn.
  const ab = await act(h, rec, 's0', { kind: 'abandon' });
  assert.ok(ab.ok);
  rec = ab.rec;
  assert.deepEqual((rec.state as AS).abandoned, ['s0']);
  assert.ok(rec.bots.includes('s0'));
  assert.equal(rec.revealBarrierSeq, rec.seq);
  assert.equal(rec.log.at(-1)?.kind, 'abandon');
  assert.equal((await act(h, rec, 's0', { kind: 'undo' })).ok, false, 'abandon cannot be undone');
  assert.equal((await act(h, rec, 's0', { kind: 'abandon' })).ok, false, 'seat cannot abandon twice');

  // s1 moves, then bot plays for abandoned s0 until the match ends.
  const m2 = await act(h, rec, 's1', { kind: 'move', move: 'step' });
  assert.ok(m2.ok);
  rec = await playBots(h, m2.rec);
  const m3 = await act(h, rec, 's1', { kind: 'move', move: 'step' });
  assert.ok(m3.ok);
  rec = await playBots(h, m3.rec);
  assert.ok(game.outcome(rec.state as AS));

  const replayed = await replay(h, rec, rec.log);
  assert.equal(replayed.hash, stateHash(rec.state));
  assert.deepEqual((replayed.state as AS).abandoned, ['s0']);

  // frameFor exposes timedOutSeats when provided.
  const f = await frameFor(h, rec, 's1', { timedOutSeats: ['s1'] });
  assert.deepEqual(f.timedOutSeats, ['s1']);
});

test('botDifficulty defaults to normal, forwards through botMove/playBots/Frame, and stays compatible with 3-arg games', async () => {
  const seen: (BotDifficulty | undefined)[] = [];
  type S = { turn: number };
  const tierGame: Game<S, string, S> = {
    id: 'tier-game',
    name: 'Tier Game',
    minSeats: 2,
    maxSeats: 2,
    setup: () => ({ turn: 0 }),
    activeSeats: (s) => (s.turn >= 2 ? [] : [s.turn % 2 === 0 ? 's0' : 's1']),
    getLegalMoves: (s, seat) => (s.turn < 2 && (s.turn % 2 === 0 ? 's0' : 's1') === seat ? ['easy', 'normal', 'hard'] : []),
    applyMove: (s, _seat, m) => ({ ok: true, state: { turn: s.turn + 1 }, events: [{ type: 'picked', m }] }),
    projectView: (s) => s,
    computeBotMove: (_s, _seat, _rng, difficulty) => {
      seen.push(difficulty);
      return difficulty ?? 'normal';
    },
    handleAbandon: (s) => s,
    outcome: (s) => (s.turn >= 2 ? { winners: ['s0'] } : null),
  };

  const h = hostOf(tierGame);

  // Default when botDifficulty is omitted -> 'normal'
  const recDefault = await startMatch(h, { version: 'tier@1.0.0', seats: ['s0', 's1'], bots: ['s0', 's1'], seed: 'tier-seed' });
  assert.equal(recDefault.botDifficulty, undefined);
  assert.equal(await botMove(h, recDefault, 's0'), 'normal');
  assert.equal(await botMove(h, recDefault, 's0', 'easy'), 'easy');
  const defaultFrame = await frameFor(h, recDefault, 's0');
  assert.equal(defaultFrame.botDifficulty, undefined);

  // Explicit botDifficulty on MatchInit -> persisted on MatchRecord, exposed on Frame, used by playBots
  const recHard = await startMatch(h, { version: 'tier@1.0.0', seats: ['s0', 's1'], bots: ['s0', 's1'], botDifficulty: 'hard', seed: 'tier-seed' });
  assert.equal(recHard.botDifficulty, 'hard');
  const hardFrame = await frameFor(h, recHard, 's0');
  assert.equal(hardFrame.botDifficulty, 'hard');
  const finished = await playBots(h, recHard);
  assert.deepEqual(finished.log.map((e) => e.move), ['hard', 'hard']);
  assert.deepEqual(seen, ['normal', 'easy', 'hard', 'hard']);

  // Older 3-argument computeBotMove(state, seat, rng) works unchanged and passes admission
  const legacyGame: Game<S, string, S> = {
    ...tierGame,
    id: 'legacy-bot',
    computeBotMove(s, _seat, _rng) {
      return s.turn === 0 ? 'normal' : 'normal';
    },
  };
  const legacyHost = hostOf(legacyGame);
  const legacyStart = await startMatch(legacyHost, { version: 'legacy@1.0.0', seats: ['s0', 's1'], bots: ['s0', 's1'], botDifficulty: 'hard', seed: 'legacy-seed' });
  const legacyDone = await playBots(legacyHost, legacyStart);
  assert.ok(legacyGame.outcome(legacyDone.state as S));
  const adm = await admit(legacyHost, ['s0', 's1'], { matches: 2, moves: 10 });
  assert.deepEqual(adm.problems, []);
});

import { defer, logSlice, playerInput, reseed, rngStreams, scenario } from '../src/index.ts';

test('purpose streams advance independently and planner reseeding does not advance live dice', () => {
  const a = rngStreams('root'), b = rngStreams('root');
  a.rngFor('deck').shuffle([1, 2, 3]);
  reseed(a.rngFor('planner')).rngFor('dice').next();
  for (const key of ['dice', 'events', 'dice']) assert.equal(a.rngFor(key).next(), b.rngFor(key).next());
  assert.notEqual(a.rngFor('deck').next(), b.rngFor('deck').next());
});

test('a scenario can branch, with private intents, reveal and named draw barriers', async () => {
  const rules: typeof race = { ...race, applyMove(s, seat, move, rng) {
    const drawn = move.kind === 'draw';
    if (drawn) rng.rngFor!('dice').next();
    return { ok: true, state: { ...s, turn: s.turn + 1 }, revealsHiddenInfo: !drawn,
      events: [{ type: 'deal', visibleTo: [seat], intents: [{ kind: 'DealCard', to: seat, card: 'ace' }] }] };
  } };
  const h = hostOf(rules as unknown as Game);
  const start = await scenario(h, init, []);
  for (const kind of ['draw', 'step']) {
    const branch = await scenario(h, start, [['s0', { kind }]]);
    assert.equal(start.seq, 0);
    assert.equal(branch.log[0].drew ?? false, kind === 'draw');
    assert.equal(branch.log[0].revealsHiddenInfo ?? false, kind === 'step');
    assert.equal((await act(h, branch, 's0', { kind: 'undo' })).ok, false);
    assert.deepEqual(logSlice(branch, 'spectator-redacted')[0].events, []);
    assert.deepEqual(logSlice(branch, 1)[0].events, []);
    assert.deepEqual(logSlice(branch, 0), logSlice(branch, 'replay-postgame'));
    assert.equal(logSlice(branch, { seat: 's0' })[0].events[0].intents?.[0].kind, 'DealCard');
    assert.throws(() => logSlice(branch, -1));
  }
});

test('replay checks every, last or no trusted actions in one pass, and live undo skips replay', async () => {
  const rec = await scenario(host, init, [['s0', { kind: 'step' }], ['s1', { kind: 'step' }]]);
  let checks = 0;
  const tracked = { ...host, apply: (...args: Parameters<GameHost['apply']>) => { checks++; return host.apply(...args); } };
  for (const mode of ['strict', 'new-action', 'fast'] as const) {
    checks = 0;
    const steps: number[] = [];
    const result = await replay(tracked, init, rec.log, { mode, onStep: ({ seq }) => steps.push(seq) });
    assert.deepEqual(result.state, rec.state);
    assert.deepEqual(steps, [1, 2]);
    assert.equal(checks, { strict: 2, 'new-action': 1, fast: 0 }[mode]);
  }
  assert.equal((await act({ ...host, setup: async () => assert.fail() }, rec, 's1', { kind: 'undo' })).ok, true);
  assert.deepEqual(logSlice(rec, 0, 1, 1).map(e => e.seq), [2]);
});

test('an interrupt retains the source snapshot after removal and serialisation', () => {
  const item = { points: 3 };
  const queue = defer([], { sourceId: 'removed', action: item, input: playerInput('s0', 'Pay?', true, false) });
  item.points = 0;
  const saved = JSON.parse(JSON.stringify(defer(queue, { sourceId: 'first', action: item }, true)));
  assert.deepEqual(saved.map((x: { sourceId: string }) => x.sourceId), ['first', 'removed']);
  assert.equal(saved[1].action.points, 3);
  assert.deepEqual(saved[1].input.choices, [true, false]);
});
