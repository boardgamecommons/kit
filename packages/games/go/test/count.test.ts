// Agreeing on the dead, and the way out when players don't.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { at, FINISHED, go, play, refusal, rng } from './board.ts';

const act = (s: any, seat: string, m: any) => {
  const res = go.applyMove(s, seat, m, rng) as any;
  assert.ok(res.ok, res.error);
  return res.state;
};
const agree = (s: any) => ({ kind: 'agree', marks: s.marks });
const mark = (x: number, y: number) => ({ kind: 'mark', x, y });

test('marking takes a whole chain, twice puts it back, and any change asks both players again', () => {
  let s = play(at(FINISHED), 'pass', 'pass');
  assert.deepEqual(go.activeSeats(s), ['s0', 's1'], 'both decide at once');
  s = act(s, 's0', mark(4, 0));
  assert.equal(s.dead.length, 33, 'every stone White has joined up');
  s = act(s, 's0', mark(4, 0));
  assert.deepEqual(s.dead, []);
  s = act(s, 's0', mark(8, 1));
  s = act(s, 's0', agree(s));
  assert.deepEqual(go.activeSeats(s), ['s1']);
  assert.match(refusal(s, agree(s), 's0'), /already agreed/);
  s = act(s, 's1', mark(0, 7));
  assert.deepEqual(go.activeSeats(s), ['s0', 's1'], 'the first player has to see the change');
  assert.deepEqual(s.dead, [17, 63]);
  assert.equal(refusal(s, mark(0, 0), 's0'), 'There is no stone there to mark.');
});

test('agreeing to marks that have since changed is refused, even when the same stones are marked again', () => {
  let s = act(play(at(FINISHED), 'pass', 'pass'), 's0', mark(8, 1));
  const seen = agree(s);
  // White marks Black's living group while Black's Agree is on its way.
  s = act(s, 's1', mark(0, 1));
  assert.equal(refusal(s, seen, 's0'), 'The marks have changed. Look again, then agree.');
  s = act(s, 's1', agree(s));
  assert.equal(s.phase, 'count', "White's own Agree does not end the game");
  assert.deepEqual(go.activeSeats(s), ['s0']);
  s = act(s, 's0', mark(0, 1));
  assert.deepEqual(s.dead, [17], 'the marks Black first saw');
  assert.match(refusal(s, seen, 's0')!, /have changed/);
  assert.match(refusal(s, { kind: 'agree' }, 's0')!, /have changed/, 'it has to say which marks');
  assert.ok(go.getLegalMoves(s, 's0').some((m: any) => m.kind === 'agree' && m.marks === s.marks));
  s = act(act(s, 's0', agree(s)), 's1', agree(s));
  assert.equal(s.phase, 'over');
});

test('playing on: play carries on in turn, and the next two passes end the game with every stone alive', () => {
  let s = play(at(FINISHED), 'pass', 'pass');
  s = act(s, 's0', mark(8, 1));
  s = act(s, 's1', { kind: 'resume' });
  assert.deepEqual([s.phase, s.toMove, s.dead, s.playedOn], ['play', 's0', [], true]);
  s = play(s, 'pass', 'pass');
  assert.equal(s.phase, 'over');
  // Nobody took the strays, so they stand, and the five empty points round each belong to nobody.
  assert.deepEqual(go.outcome(s)!.scores, { s0: 36 - 6 + 1, s1: 45 - 6 + 1 + 7.5 });
});

test('a bot marks what is dead, agrees, and accepts a mark that changes nothing', () => {
  const s = play(at(FINISHED), 'pass', 'pass');
  let c: any = s;
  for (let k = 0; k < 5 && go.activeSeats(c).includes('s1'); k++) c = act(c, 's1', go.computeBotMove(c, 's1', rng, 'normal'));
  assert.deepEqual(c.dead, [17, 63], 'both strays');
  assert.deepEqual(c.agreed, ['s1']);
});

test('a bot plays on when a claim would cost it the game', () => {
  // White is well ahead. Black calls White's living side dead.
  const s = play(at(FINISHED), 'pass', 'pass');
  let c = act(s, 's0', mark(4, 0));
  let m = go.computeBotMove(c, 's1', rng, 'normal');
  // It has its own say first.
  for (; m.kind === 'mark'; m = go.computeBotMove(c, 's1', rng, 'normal')) c = act(c, 's1', m);
  assert.deepEqual(m, { kind: 'resume' });
});

test('after playing on, a bot takes the dead stones that would otherwise count', () => {
  let s: any = { ...play(at(FINISHED), 'pass', 'pass'), ply: 40 };
  s = act(s, 's0', { kind: 'resume' });
  s = play(s, 'pass');
  for (let k = 0; k < 30 && s.phase === 'play'; k++) s = act(s, s.toMove, s.toMove === 's1' ? go.computeBotMove(s, 's1', rng, 'hard') : { kind: 'pass' });
  assert.notEqual(s.board.cells[17], 's0', 'the black stray is off the board');
});
