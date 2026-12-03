import assert from 'node:assert/strict';
import { test } from 'node:test';
import { admit, hostOf, type Game } from '../src/index.ts';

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
