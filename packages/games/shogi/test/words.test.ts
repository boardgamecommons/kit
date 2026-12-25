// What a game of Shogi says about itself: the move log, the same said aloud, and the story at the end.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createRng, type Frame, type Game } from '@boardgamecommons/core';
import { finished } from '../../../core/test/finished.ts';
import { KINDS } from '../src/board.ts';
import rules from '../src/index.ts';
import { describeEvent, sayEvent } from '../ui/events.ts';
import { story } from '../ui/story.ts';

const game = rules as unknown as Game<any, any, any>;
const names = { s0: 'Priya', s1: 'Alex' };
const rng = createRng('words');

/** Plays moves written 7g7f, 8h2b+ or B*3c, or by name such as resign, and gives a spectator's frame. */
function table(moves: string): Frame {
  let s = game.setup({ seats: ['s0', 's1'], rng });
  const log = moves.split(' ').map((m, seq) => {
    const seat = s.toMove;
    const move = m[1] === '*' ? { kind: 'drop', man: KINDS[' PLNSGBR'.indexOf(m[0])], to: m.slice(2) } : /\d/.test(m) ? { kind: 'move', from: m.slice(0, 2), to: m.slice(2, 4), ...(m[4] ? { promote: true } : {}) } : { kind: m };
    const res = game.applyMove(s, seat, move, rng) as any;
    assert.ok(res.ok, `${m}: ${res.error}`);
    s = res.state;
    return { seq, seat, events: res.events };
  });
  return { view: game.projectView(s, null), seats: ['s0', 's1'], seat: null, activeSeats: game.activeSeats(s), legalMoves: [], log, bots: [], seatNames: names, outcome: game.outcome(s), seq: log.length } as unknown as Frame;
}
const events = (f: Frame) => f.log.flatMap((e) => e.events);
const LESSON = '7g7f 3c3d 8h2b+ 6a7b 2b2a 5c5d B*3c 5a6a N*5c 6a5b 5c4a+ 5b4a G*5a';

test('the log is as players write it, and is said aloud in words', () => {
  const all = events(table(LESSON));
  assert.deepEqual(all.map((e) => describeEvent(e, names)).slice(-3), ['played Kx4a', 'played G*5a', 'Priya won by checkmate']);
  const said = all.map((e) => sayEvent(e, names));
  assert.equal(said[0], 'moved the pawn from 7g to 7f');
  assert.equal(said[2], 'moved the bishop from 8h to 2b and took a bishop, and it became a horse');
  assert.equal(said[4], 'moved the horse from 2b to 2a and took a knight');
  assert.equal(said[6], 'dropped a bishop on 3c, check');
  assert.equal(said[10], 'moved the knight from 5c to 4a and took a gold, and it became a promoted knight');
});

test('endings are in plain words, both ways', () => {
  const words = (moves: string) => {
    const all = events(table(moves)).filter((e) => e.type !== 'moved' && e.type !== 'dropped');
    assert.deepEqual(all.map((e) => sayEvent(e, names)), all.map((e) => describeEvent(e, names)));
    return all.map((e) => describeEvent(e, names));
  };
  assert.deepEqual(words('7g7f resign'), ['resigned', 'Priya won by resignation']);
  assert.deepEqual(words(Array(3).fill('2h3h 8b7b 3h2h 7b8b').join(' ')), ['the game was drawn: the same position four times']);
  const one = (event: object) => describeEvent(event as any, names);
  assert.equal(one({ type: 'entered', seat: 's0', points: 30 }), 'entered with 30 points');
  assert.equal(one({ type: 'ended', how: 'entered', winner: 's0' }), 'Priya won by entering');
  assert.equal(one({ type: 'ended', how: 'perpetual', winner: 's1' }), 'Alex won because the other player kept giving check');
  assert.equal(one({ type: 'turn-timeout' }), null);
});

test('the story counts what a trade really won, and ends on the mate', async () => {
  const told = await story(table(LESSON));
  assert.equal(told.how, 'By checkmate, in 13 moves');
  assert.deepEqual(told.turns.at(-1), { seq: 12, text: '{s0} gave mate with G*5a' });
  assert.deepEqual(told.best.s0, { seq: 12, text: 'Gave mate with G*5a' });
  assert.equal(told.turns[0].text, '{s0} took a bishop and made a horse with Bx2b+');
  // Bishops traded, so nobody won anything.
  const even = await story(table('7g7f 3c3d 8h2b 3a2b resign'));
  assert.deepEqual([even.how, even.turns, even.best], ['By resignation, in 4 moves', [], {}]);
  const drawn = await story(table(Array(3).fill('2h3h 8b7b 3h2h 7b8b').join(' ')));
  assert.deepEqual([drawn.how, drawn.turns], ['The same position four times, after 12 moves', []]);
});

test('a whole match of bots is told from what a spectator sees', async () => {
  const { frame } = await finished(rules, 2, 'story-1');
  const told = await story(frame);
  assert.ok(told.how.length > 0 && told.turns.length <= 3);
  for (const m of [...told.turns, ...Object.values(told.best)]) assert.ok(frame.log.some((e) => e.seq === m.seq), 'every moment is in the log');
});
