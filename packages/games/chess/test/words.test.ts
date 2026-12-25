// What a game of Chess says about itself: the move log, the same said aloud, and the story at the end.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createRng, type Frame, type Game } from '@boardgamecommons/core';
import { finished } from '../../../core/test/finished.ts';
import rules from '../src/index.ts';
import { describeEvent, sayEvent } from '../ui/events.ts';
import { story } from '../ui/story.ts';

const game = rules as unknown as Game<any, any, any>;
const names = { s0: 'Priya', s1: 'Alex' };
const rng = createRng('words');

/** Plays moves written e2e4, or e7e8q for a queen, or by name such as resign, and gives a spectator's frame. */
function table(moves: string): Frame {
  let s = game.setup({ seats: ['s0', 's1'], rng });
  const log = moves.split(' ').map((m, seq) => {
    const seat = s.toMove;
    const res = game.applyMove(s, seat, m.length > 5 || !/\d/.test(m) ? { kind: m } : { kind: 'move', from: m.slice(0, 2), to: m.slice(2, 4), ...(m[4] ? { becomes: 'queen' } : {}) }, rng) as any;
    assert.ok(res.ok, `${m}: ${res.error}`);
    s = res.state;
    return { seq, seat, events: res.events };
  });
  return { view: game.projectView(s, null), seats: ['s0', 's1'], seat: null, bots: [], log, outcome: game.outcome(s) } as unknown as Frame;
}
const events = (f: Frame) => f.log.flatMap((e) => e.events);

test('the log is in standard notation, and is said aloud in words', () => {
  const all = events(table('e2e4 d7d5 e4d5 g8f6 f1b5 c7c6 d5c6 a7a6 c6b7 a6b5 g1f3 d8a5 e1g1 a5a2 b7a8q'));
  assert.deepEqual(all.map((e) => describeEvent(e, names)).slice(-3), ['played O-O', 'played Qxa2', 'played bxa8=Q']);
  const said = all.map((e) => sayEvent(e, names));
  assert.equal(said[3], 'moved the knight from g8 to f6');
  assert.equal(said[4], 'moved the bishop from f1 to b5, check');
  assert.equal(said[6], 'moved the pawn from d5 to c6 and took a pawn');
  assert.equal(said[12], 'castled on the king’s side');
  assert.equal(said[14], 'moved the pawn from b7 to a8 and took a rook, and it became a queen');
  assert.equal(sayEvent(events(table('e2e4 a7a6 e4e5 d7d5 e5d6')).at(-1)!, names), 'moved the pawn from e5 to d6 and took a pawn in passing');
});

test('offers and endings are in plain words, both ways', () => {
  const words = (moves: string) => {
    const all = events(table(moves));
    assert.deepEqual(all.filter((e) => e.type !== 'moved').map((e) => sayEvent(e, names)), all.filter((e) => e.type !== 'moved').map((e) => describeEvent(e, names)));
    return all.filter((e) => e.type !== 'moved').map((e) => describeEvent(e, names));
  };
  assert.deepEqual(words('offer e2e4 e7e5'), ['offered a draw', 'Alex declined the draw']);
  assert.deepEqual(words('offer e2e4 accept'), ['offered a draw', 'accepted the draw', 'the game was drawn by agreement']);
  assert.deepEqual(words('e2e4 resign'), ['resigned', 'Priya won by resignation']);
  assert.deepEqual(words('f2f3 e7e5 g2g4 d8h4'), ['Alex won by checkmate']);
  assert.deepEqual(words('g1f3 g8f6 f3g1 f6g8 g1f3 g8f6 f3g1 f6g8 claim'), ['claimed a draw', 'the game was drawn: the same position three times']);
  assert.equal(describeEvent({ type: 'turn-timeout' } as any, names), null);
});

test('the story counts what a trade really won, and ends on the mate', async () => {
  // The lesson's game: a bishop for a knight, then mate.
  const told = await story(table('e2e4 e7e5 f1c4 b8c6 g1f3 d7d6 e1g1 c8g4 h2h3 g4f3 d1f3 c6d4 f3f7'));
  assert.deepEqual(told, {
    how: 'By checkmate, in 7 moves',
    turns: [{ seq: 12, text: '{s0} gave mate with Qxf7#' }],
    best: { s0: { seq: 12, text: 'Gave mate with Qxf7#' } },
  });
  // White wins a rook and a new queen with one pawn, and Black never takes them back.
  const queen = await story(table('e2e4 d7d5 e4d5 g8f6 f1b5 c7c6 d5c6 a7a6 c6b7 a6b5 b7a8q resign'));
  assert.equal(queen.how, 'By resignation, in 6 moves');
  assert.deepEqual(queen.turns.at(-1), { seq: 10, text: '{s0} took a rook and made a queen with bxa8=Q' });
  assert.deepEqual(queen.best.s1, { seq: 9, text: 'Took a bishop with axb5' });
  const drawn = await story(table('offer e2e4 accept'));
  assert.deepEqual([drawn.how, drawn.turns, drawn.best], ['By agreement, after 1 move', [], {}]);
});

test('a whole match of bots is told from what a spectator sees', async () => {
  const { frame } = await finished(rules, 2, 'story-1');
  const told = await story(frame);
  assert.ok(told.how.length > 0 && told.turns.length <= 3);
  for (const m of [...told.turns, ...Object.values(told.best)]) assert.ok(frame.log.some((e) => e.seq === m.seq), 'every moment is in the log');
});
