// Teams, shared wins, and rolls that no undo crosses.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import partners from '../../../checks/fixtures/partners/src/index.ts';
import { togetherHolds } from '../src/teams.ts';
import { act, admit, frameFor, hostOf, replay, startMatch, stateHash, teamTalk, type Game, type Json } from '../src/index.ts';

const seats = ['s0', 's1', 's2', 's3'];
const game = partners as unknown as Game;
const RED = { s0: 'Red', s1: 'Blue', s2: 'Red', s3: 'Blue' };
const start = (g: Game = game) => startMatch(hostOf(g), { version: 'partners@1.0.0+t', seats, bots: [], seed: 'teams' });
const leaks = async (change: Partial<Game>) => (await admit(hostOf({ ...game, ...change }), seats)).problems.filter((p) => p.kind === 'leak');

test('every frame names the teams, and only a seat that may write to its team is told so', async () => {
  const host = hostOf({ ...game, teamChat: () => ['s0'] });
  const rec = await start();
  for (const seat of [...seats, null]) {
    const frame = await frameFor(host, rec, seat);
    assert.deepEqual(frame.teams, RED);
    assert.equal(frame.teamChat, seat === 's0' ? true : undefined);
  }
  const { teams, teamChat, ...plain } = game;
  const frame = await frameFor(hostOf(plain as Game), rec, 's0');
  assert.ok(!('teams' in frame) && !('teamChat' in frame), 'a game without teams has the frame it always had');
});

test('what is said to a team is heard by that team and no one else', () => {
  const status = { teams: RED, teamChat: ['s0', 's1'] };
  assert.deepEqual(teamTalk(status, seats, 's0'), { team: 'Red', seats: ['s0', 's2'] });
  assert.deepEqual(teamTalk(status, seats, 's1'), { team: 'Blue', seats: ['s1', 's3'] });
  for (const seat of ['s2', 'stranger', null]) assert.equal(teamTalk(status, seats, seat), null);
  assert.equal(teamTalk({ teams: RED }, seats, 's0'), null);
  assert.equal(teamTalk({ teams: { s0: 'Red' }, teamChat: ['s0'] }, seats, 's0'), null, 'nobody to hear it');
});

test('admission passes a game that keeps its teams’ secrets, and catches one that tells a rival', async () => {
  assert.deepEqual((await admit(hostOf(game), seats)).problems, []);
  // A log entry to the seat beside the player, not the one across.
  const beside: Game['applyMove'] = (s, seat, move, rng) => {
    const res = game.applyMove(s, seat, move, rng);
    return res.ok ? { ...res, events: res.events.map((e) => (e.type === 'code' ? { ...e, visibleTo: [seat, seats[(seats.indexOf(seat) + 1) % 4]] } : e)) } : res;
  };
  assert.ok((await leaks({ applyMove: beside })).some((p) => /reached s\d's log/.test(p.message)));

  // A rival's view, a team name, and a spectator's view.
  const codes = (s: Json) => (s as any).codes as Record<string, string>;
  assert.ok((await leaks({ projectView: (s, seat) => ({ ...(game.projectView(s, seat) as object), code: codes(s).Red }) })).length);
  assert.ok((await leaks({ teams: (s) => ({ ...RED, s0: codes(s).Red }) })).some((p) => p.message.includes('spectator')));
  assert.ok((await leaks({ projectView: (s, seat) => (seat === null ? { codes: codes(s) } : game.projectView(s, seat)) })).some((p) => p.message.includes('spectator')));
});

test('an undo never crosses chance, and a match with teams replays to the same end', async () => {
  const host = hostOf(game);
  let rec = await start();
  const play = async (type: string) => {
    const seat = seats[rec.seq % 4];
    const res = await act(host, rec, seat, { kind: 'move', move: { type } });
    assert.ok(res.ok);
    rec = res.rec;
    return seat;
  };
  let seat = await play('pass');
  assert.ok((await act(host, rec, seat, { kind: 'undo' })).ok, 'nothing was drawn');
  for (const type of ['roll', 'code']) {
    seat = await play(type);
    const undo = await act(host, rec, seat, { kind: 'undo' });
    assert.ok(!undo.ok && /chance/.test(undo.error), `${type}: ${JSON.stringify(undo)}`);
  }
  // A move made after the roll goes back, and the roll before it stays.
  const before = stateHash(rec.state);
  seat = await play('pass');
  const back = await act(host, rec, seat, { kind: 'undo' });
  assert.ok(back.ok && stateHash(back.rec.state) === before);
  while (!(await host.status(rec.state)).outcome) await play('roll');
  assert.equal((await replay(host, rec, rec.log)).hash, stateHash(rec.state));
  const { outcome } = await host.status(rec.state);
  assert.ok(outcome!.winners.length % 2 === 0 && outcome!.teamScores);
});

test('a shared result that contradicts itself is refused in words', async () => {
  const rec = await start();
  const ends = (outcome: unknown) => hostOf({ ...game, outcome: () => outcome as any }).status(rec.state);
  await ends({ winners: seats, together: { won: true, level: 2, levels: 5 } });
  await ends({ winners: [], together: { won: false } });
  await assert.rejects(async () => ends({ winners: [], together: { won: true } }), /every seat/);
  await assert.rejects(async () => ends({ winners: [], together: { won: false, level: 6, levels: 5 } }), /level/);
  await assert.rejects(async () => ends({ winners: ['s0'], teamScores: { Red: 'lots' } }), /teamScores/);
  await assert.rejects(async () => hostOf({ ...game, teams: () => ({ s0: '' }) }).status(rec.state), /team's name/);
});

test('a team name that tells a secret in other letters is a leak', async () => {
  const named = (name: string) => ({
    teams: () => ({ s0: name }),
    secretsFor: (s: Json, seat: string | null) => [...game.secretsFor!(s, seat), ...(seat === 's0' ? [] : ['traitor'])],
  });
  assert.ok((await leaks(named('Traitors'))).some((p) => p.message.includes('team name')));
  assert.deepEqual(await leaks(named('Red')), []);
});

test('a table that wins together has every seat in winners, or admission refuses it and no frame says it won', async () => {
  const some = { winners: ['s0', 's1'], together: { won: true } };
  assert.ok(!togetherHolds(some, seats) && togetherHolds({ ...some, winners: seats }, seats));
  const host = hostOf({ ...game, outcome: (s) => (game.outcome(s) ? some : null) });
  assert.ok((await admit(host, seats)).problems.some((p) => p.message.includes('every seat')));
  let rec = await start();
  while (rec.seq < 12) rec = ((await act(host, rec, seats[rec.seq % 4], { kind: 'move', move: { type: 'pass' } })) as any).rec;
  const { outcome } = await frameFor(host, rec, 's0');
  assert.deepEqual([outcome!.winners, outcome!.together], [['s0', 's1'], undefined]);
});
