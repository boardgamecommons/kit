import { test } from 'node:test';
import assert from 'node:assert/strict';
import { act, frameFor, hostOf, playBots, replay, startMatch, stateHash, type Game } from '../src/index.ts';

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

test('bots play to the end and replay reproduces the final hash', async () => {
  const rec = await playBots(host, await startMatch(host, { ...init, bots: ['s0', 's1'] }));
  assert.ok(race.outcome(rec.state as any));
  assert.equal((await replay(host, rec, rec.log)).hash, stateHash(rec.state));
  assert.equal((await act(host, rec, 's0', { kind: 'move', move: { kind: 'step' } })).ok, false);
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

test('abandon records a log entry, raises revealBarrierSeq, adds seat to bots, and replays deterministically', async () => {
  const withAbandon: Game<S & { abandoned: string[] }, M, any> = {
    ...race,
    setup: (ctx) => ({ ...race.setup(ctx), abandoned: [] }),
    applyMove(s, seat, m, rng) {
      const r = race.applyMove(s, seat, m, rng);
      return r.ok ? { ...r, state: { ...r.state, abandoned: s.abandoned } } : r;
    },
    handleAbandon: (s, seat) => ({ ...s, abandoned: [...s.abandoned, seat] }),
  };
  const h = hostOf(withAbandon as unknown as Game);
  let rec = await startMatch(h, init);
  rec = ((await act(h, rec, 's0', { kind: 'move', move: { kind: 'step' } })) as any).rec;
  const ab = await act(h, rec, 's0', { kind: 'abandon' }, [{ type: 'seat-left', seat: 's0' }]);
  assert.ok(ab.ok);
  rec = ab.rec;
  assert.deepEqual(rec.bots, ['s0']);
  assert.equal(rec.revealBarrierSeq, rec.seq);
  assert.equal(rec.log.at(-1)?.kind, 'abandon');
  assert.deepEqual((rec.state as any).abandoned, ['s0']);
  // Cannot undo across an abandon event.
  assert.equal((await act(h, rec, 's0', { kind: 'undo' })).ok, false);
  // Cannot abandon a seat that is already a bot.
  assert.equal((await act(h, rec, 's0', { kind: 'abandon' })).ok, false);
  // Subsequent moves + bot turns still replay deterministically to the same final hash.
  rec = ((await act(h, rec, 's1', { kind: 'move', move: { kind: 'step' } })) as any).rec;
  rec = await playBots(h, rec);
  assert.equal((await replay(h, rec, rec.log)).hash, stateHash(rec.state));
  // frameFor exposes timedOutSeats when provided.
  const f = await frameFor(h, rec, 's1', ['s1']);
  assert.deepEqual(f.timedOutSeats, ['s1']);
});
