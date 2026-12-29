import assert from 'node:assert/strict';
import { test } from 'node:test';
import { admit, describeProblem, frameFor, hostOf, type Game, type MatchRecord } from '../src/index.ts';

const token = 'private-team-clue';
const seats = ['ally-a', 'ally-b', 'other'];

function teamGame(extraViewer?: string) {
  const game: Game = {
    id: 'shared-clue',
    name: 'Shared Clue',
    minSeats: 3,
    maxSeats: 3,
    setup: () => ({ token }),
    activeSeats: () => [],
    getLegalMoves: () => [],
    applyMove: () => ({ ok: false, error: 'Game over.' }),
    projectView: (state, viewer) => viewer === extraViewer || viewer?.startsWith('ally-') ? state : {},
    computeBotMove: () => null,
    handleAbandon: state => state,
    outcome: () => ({ winners: [] }),
    secretAudiences: () => ({ [token]: ['ally-a', 'ally-b'] }),
  };
  return game;
}

test('admission accepts a clue shared with its declared team', async () => {
  const host = hostOf(teamGame());
  const state = await host.setup(seats, 'test');
  assert.deepEqual((await host.view(state, 'ally-b')).view, { token });
  assert.deepEqual((await host.view(state, 'other')).view, {});
  assert.deepEqual((await admit(host, seats)).problems, []);
});

test('admission rejects the same clue in an unauthorised seat view', async () => {
  const { problems } = await admit(hostOf(teamGame('other')), seats);
  assert.ok(problems.some(problem => problem.kind === 'leak' && problem.message.includes('reached other')));
});

test('each problem names its seed and move, and that seed alone plays it again (ticket 73)', async () => {
  const host = hostOf(teamGame('other'));
  const [problem] = (await admit(host, seats, { matches: 3 })).problems;
  assert.ok(Number.isInteger(problem.seed) && Number.isInteger(problem.seq), JSON.stringify(problem));
  const again = await admit(host, seats, { matches: 1, first: problem.seed });
  assert.ok(again.problems.some((p) => p.seed === problem.seed && p.seq === problem.seq && p.message === problem.message));
  assert.match(describeProblem(problem), new RegExp(`^seed ${problem.seed}, move ${problem.seq}: `));
});

test('an irreversible move cannot put a still-private token in its public event', async () => {
  const owner = 'ally-a';
  const base = teamGame();
  const host = hostOf({
    ...base,
    activeSeats: state => state === 'discarded' ? [] : [owner],
    getLegalMoves: (state, seat) => state !== 'discarded' && seat === owner ? [{ kind: 'discard', card: token }] : [],
    applyMove: () => ({ ok: true, state: 'discarded', events: [{ type: 'discard', card: token }], reveal: true }),
    projectView: (state, seat) => state !== 'discarded' && seat === owner ? { card: token } : null,
    outcome: state => state === 'discarded' ? { winners: [owner] } : null,
    secretAudiences: state => ({ [token]: state === 'discarded' ? [] : [owner] }),
  });
  const { problems } = await admit(host, seats, { matches: 1, moves: 1 });
  assert.ok(problems.some(problem => problem.kind === 'leak' && problem.message.includes("other's log")));
});

test('a public ballot shows only its title and labels, and is checked by admission', async () => {
  const ballot = { title: 'Vote', choices: [{ label: 'Yes', move: 'yes' }], cast: { 'ally-a': true } };
  const game = { ...teamGame(), tableBallot: () => ballot };
  const host = hostOf(game);
  const state = await host.setup(seats, 'test');
  const rec = { seq: 0, state, log: [], seed: 'private-a' } as unknown as MatchRecord;
  const shown = (await frameFor(host, rec, null)).tableBallot!;
  assert.notEqual((await frameFor(host, { ...rec, seed: 'private-b' }, null)).tableBallot!.key, shown.key);
  assert.deepEqual({ ...shown, key: '' }, { key: '', title: 'Vote', choices: [{ label: 'Yes' }] });
  assert.equal((await frameFor(host, rec, seats[0])).tableBallot, undefined);

  // An undo can return to the same seq with a different public table; the key must change with it.
  const other = await frameFor(hostOf({ ...game, projectView: () => ({ nominee: 'other' }) }), rec, null);
  assert.notEqual(other.tableBallot!.key, shown.key);

  const invalid = hostOf({ ...game, tableBallot: () => ({ ...ballot, choices: [] }) });
  await assert.rejects(admit(invalid, seats), /at least one labelled move/);

  const leaking = hostOf({ ...game, tableBallot: () => ({ ...ballot, choices: [{ label: token, move: 'yes' }] }) });
  const { problems } = await admit(leaking, seats);
  assert.ok(problems.some(problem => problem.kind === 'leak' && problem.message.includes('spectator')));
});

test('a newly minted deterministic secret leaked into a public log event is caught by admission', async () => {
  const voter = 'ally-a';
  const minted = 'secret-ballot-ally-a';
  const host = hostOf({
    ...teamGame(),
    setup: () => ({ cast: false, ballot: null as string | null }),
    activeSeats: state => (state as { cast: boolean }).cast ? [] : [voter],
    getLegalMoves: (state, seat) => !(state as { cast: boolean }).cast && seat === voter ? [{ kind: 'vote' }] : [],
    applyMove: () => ({ ok: true, state: { cast: true, ballot: minted }, events: [{ type: 'vote.cast', ballot: minted }] }),
    projectView: (state, seat) => {
      const s = state as { cast: boolean; ballot: string | null };
      return s.cast && seat === voter ? { ballot: s.ballot } : null;
    },
    outcome: state => (state as { cast: boolean }).cast ? { winners: [voter] } : null,
    secretAudiences: state => {
      const s = state as { ballot: string | null };
      return s.ballot ? { [s.ballot]: [voter] } : {};
    },
  });
  const { problems } = await admit(host, seats, { matches: 1, moves: 1 });
  assert.ok(problems.some(problem => problem.kind === 'leak' && problem.message.includes("other's log")), JSON.stringify(problems));
  assert.ok(problems.some(problem => problem.kind === 'leak' && problem.message.includes("ally-b's log")), JSON.stringify(problems));
  assert.ok(problems.some(problem => problem.kind === 'leak' && problem.message.includes("a spectator's log")), JSON.stringify(problems));
});

test('a reveal move recycling a previously public token into a secret does not trigger a false positive', async () => {
  const actor = 'ally-a';
  const recycled = 'public-card-7D';
  const host = hostOf({
    ...teamGame(),
    setup: () => ({ phase: 'trick', table: [recycled], hidden: null as string | null }),
    activeSeats: state => (state as { phase: string }).phase === 'trick' ? [actor] : [],
    getLegalMoves: (state, seat) => (state as { phase: string }).phase === 'trick' && seat === actor ? [{ kind: 'score' }] : [],
    applyMove: () => ({
      ok: true,
      state: { phase: 'done', table: [], hidden: recycled },
      events: [{ type: 'trick.won', cards: [recycled] }],
      reveal: true,
    }),
    projectView: (state, seat) => {
      const s = state as { phase: string; table: string[]; hidden: string | null };
      return { table: s.table, hidden: seat === actor ? s.hidden : null };
    },
    outcome: state => (state as { phase: string }).phase === 'done' ? { winners: [actor] } : null,
    secretAudiences: () => ({}),
    secretsFor: (state, viewer) => {
      const s = state as { hidden: string | null };
      return s.hidden && viewer !== actor ? [s.hidden] : [];
    },
  });
  const { problems } = await admit(host, seats, { matches: 1, moves: 1 });
  assert.deepEqual(problems, []);
});

test('admission catches exposing a hidden deck card without reveal: true (peek-and-undo bypass)', async () => {
  type S = { deck: string[]; hand: Record<string, string[]>; done: boolean };
  const makeGame = (reveal: boolean): Game<S, { kind: 'draw' }, any> => ({
    id: 'missing-reveal-draw',
    name: 'Missing Reveal Draw',
    minSeats: 2,
    maxSeats: 2,
    setup: () => ({ deck: ['SECRET_A', 'SECRET_B'], hand: { s0: [], s1: [] }, done: false }),
    activeSeats: (s) => (s.done ? [] : ['s0']),
    getLegalMoves: (s, seat) => (!s.done && seat === 's0' ? [{ kind: 'draw' }] : []),
    applyMove: (s, seat) => {
      const [top, ...rest] = s.deck;
      return {
        ok: true,
        reveal,
        state: { deck: rest, hand: { ...s.hand, [seat]: [...s.hand[seat], top] }, done: true },
        events: [{ type: 'draw', seat }],
      };
    },
    projectView: (s, viewer) => ({
      deckCount: s.deck.length,
      hand: viewer ? s.hand[viewer] : [],
    }),
    computeBotMove: () => ({ kind: 'draw' }),
    handleAbandon: (s) => s,
    outcome: (s) => (s.done ? { winners: ['s0'] } : null),
    secretsFor: (s, viewer) => [
      ...s.deck,
      ...Object.entries(s.hand).flatMap(([seat, cards]) => (seat === viewer ? [] : cards)),
    ],
  });

  const missingReveal = await admit(hostOf(makeGame(false) as unknown as Game), ['s0', 's1'], { matches: 1, moves: 5 });
  assert.ok(
    missingReveal.problems.some((p) => p.kind === 'leak' && p.seed === 0 && p.seq === 1 && p.message.includes('SECRET_A') && p.message.includes("s0's view") && p.message.includes('reveal: true')),
    JSON.stringify(missingReveal.problems),
  );

  const withReveal = await admit(hostOf(makeGame(true) as unknown as Game), ['s0', 's1'], { matches: 1, moves: 5 });
  assert.deepEqual(withReveal.problems, []);
});

test('admission catches a consumed prior secret leaked into public logs without reveal: true', async () => {
  type S = { deck: string[]; done: boolean };
  const burnedSecretGame: Game<S, { kind: 'burn' }, any> = {
    id: 'burned-secret-log',
    name: 'Burned Secret Log',
    minSeats: 2,
    maxSeats: 2,
    setup: () => ({ deck: ['SECRET_A', 'SECRET_B'], done: false }),
    activeSeats: (s) => (s.done ? [] : ['s0']),
    getLegalMoves: (s, seat) => (!s.done && seat === 's0' ? [{ kind: 'burn' }] : []),
    applyMove: (s, seat) => {
      const [burned, ...rest] = s.deck;
      return {
        ok: true,
        state: { deck: rest, done: true },
        events: [{ type: 'burn', seat, card: burned }],
      };
    },
    projectView: (s) => ({ deckCount: s.deck.length }),
    computeBotMove: () => ({ kind: 'burn' }),
    handleAbandon: (s) => s,
    outcome: (s) => (s.done ? { winners: ['s0'] } : null),
    secretsFor: (s) => s.deck,
  };

  const { problems } = await admit(hostOf(burnedSecretGame as unknown as Game), ['s0', 's1'], { matches: 1, moves: 5 });
  assert.ok(problems.some((p) => p.kind === 'leak' && p.seed === 0 && p.seq === 1 && p.message.includes('SECRET_A') && p.message.includes("s0's log") && p.message.includes('reveal: true')), JSON.stringify(problems));
  assert.ok(problems.some((p) => p.kind === 'leak' && p.seed === 0 && p.seq === 1 && p.message.includes('SECRET_A') && p.message.includes("s1's log") && p.message.includes('reveal: true')), JSON.stringify(problems));
  assert.ok(problems.some((p) => p.kind === 'leak' && p.seed === 0 && p.seq === 1 && p.message.includes('SECRET_A') && p.message.includes("a spectator's log") && p.message.includes('reveal: true')), JSON.stringify(problems));
});

test('admission allows legitimate non-reveal plays from a mover\'s own hand', async () => {
  type S = { hands: Record<string, string[]>; table: string[]; done: boolean };
  const handPlayGame: Game<S, { kind: 'play'; card: string }, any> = {
    id: 'hand-play-non-reveal',
    name: 'Hand Play Non-Reveal',
    minSeats: 2,
    maxSeats: 2,
    setup: () => ({ hands: { s0: ['OWN_CARD_2C'], s1: ['OTHER_CARD_3D'] }, table: [], done: false }),
    activeSeats: (s) => (s.done ? [] : ['s0']),
    getLegalMoves: (s, seat) => (!s.done && seat === 's0' ? s.hands.s0.map((card) => ({ kind: 'play', card })) : []),
    applyMove: (s, seat, move) => ({
      ok: true,
      state: {
        hands: { ...s.hands, [seat]: s.hands[seat].filter((c) => c !== move.card) },
        table: [...s.table, move.card],
        done: true,
      },
      events: [{ type: 'play', seat, card: move.card }],
    }),
    projectView: (s, viewer) => ({
      table: s.table,
      hand: viewer ? s.hands[viewer] : [],
    }),
    computeBotMove: (s, seat) => ({ kind: 'play', card: s.hands[seat][0] }),
    handleAbandon: (s) => s,
    outcome: (s) => (s.done ? { winners: ['s0'] } : null),
    secretsFor: (s, viewer) => Object.entries(s.hands).flatMap(([seat, cards]) => (seat === viewer ? [] : cards)),
  };

  const { problems } = await admit(hostOf(handPlayGame as unknown as Game), ['s0', 's1'], { matches: 1, moves: 5 });
  assert.deepEqual(problems, []);
});

