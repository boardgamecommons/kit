// What a game of Chinese Chess says about itself: the move log, the same said aloud, and the story at the end.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createRng, type Frame } from '@boardgamecommons/core';
import { finished } from '../../../core/test/finished.ts';
import { describeEvent, moveWords, sayEvent } from '../ui/events.ts';
import { story } from '../ui/story.ts';
import { game, read, seats, SHORT } from './at.ts';

const names = { s0: 'Priya', s1: 'Alex' };
const rng = createRng('words');

/** Plays moves and gives a spectator's frame. */
function table(moves: string): Frame {
  let s = game.setup({ seats, rng });
  const log = moves.split(' ').map((m, seq) => {
    const seat = s.toMove;
    const res = game.applyMove(s, seat, read(m), rng) as any;
    assert.ok(res.ok, `${m}: ${res.error}`);
    s = res.state;
    return { seq, seat, events: res.events };
  });
  return { view: game.projectView(s, null), seats, seat: null, activeSeats: game.activeSeats(s), legalMoves: [], log, bots: [], seatNames: names, outcome: game.outcome(s), seq: log.length } as unknown as Frame;
}
const events = (f: Frame) => f.log.flatMap((e) => e.events);
const AROUND = 'a1a2 a10a9 a2a1 a9a10';

test('the log is as players write it, and is said aloud in words', () => {
  const all = events(table(SHORT));
  assert.deepEqual(all.map((e) => describeEvent(e, names)).slice(-3), ['played C3=6', 'played C8=5, check', 'Priya won by checkmate']);
  const said = all.map((e) => sayEvent(e, names));
  assert.equal(said[0], 'moved the horse on file 8 forward to file 7');
  assert.equal(said[4], 'moved the cannon on file 5 forward 4 and took a soldier');
  assert.equal(said[5], 'moved the cannon on file 3 back 1');
  assert.equal(said[8], 'moved the cannon on file 8 across to file 5, check');
});

test('front, rear and counted pieces are said in words too', () => {
  assert.equal(moveWords('+R=9', 'chariot'), 'the front chariot across to file 9');
  assert.equal(moveWords('-H+8', 'horse'), 'the rear horse forward to file 8');
  assert.equal(moveWords('35=6', 'soldier'), 'the third soldier on file 5 across to file 6');
});

test('endings are in plain words, both ways', () => {
  const words = (moves: string) => {
    const all = events(table(moves)).filter((e) => e.type !== 'moved');
    assert.deepEqual(all.map((e) => sayEvent(e, names)), all.map((e) => describeEvent(e, names)));
    return all.map((e) => describeEvent(e, names));
  };
  assert.deepEqual(words('b1c3 resign'), ['resigned', 'Priya won by resignation']);
  assert.deepEqual(words('offer b1c3 accept'), ['offered a draw', 'accepted the draw', 'the game was drawn by agreement']);
  assert.deepEqual(words('offer b1c3 b10c8'), ['offered a draw', 'Alex declined the draw']);
  assert.deepEqual(words(`${AROUND} ${AROUND}`), ['the game was drawn: the same position three times']);
  const one = (how: string, winner: string | null) => describeEvent({ type: 'ended', how, winner } as any, names);
  assert.equal(one('perpetual-chase', 's1'), 'Alex won because the other player kept chasing the same piece');
  assert.equal(one('dead', null), 'the game was drawn: neither side has a piece left that can cross the river');
  assert.equal(describeEvent({ type: 'turn-timeout' } as any, names), null);
});

test('the story counts what a trade really won, and ends on the mate', async () => {
  const told = await story(table(SHORT));
  assert.equal(told.how, 'By checkmate, in 5 moves');
  assert.deepEqual(told.turns.at(-1), { seq: 8, text: '{s0} gave mate with C8=5' });
  assert.deepEqual(told.best.s0, { seq: 8, text: 'Gave mate with C8=5' });
  // A cannon for a horse: only the player who came out ahead has a moment.
  const trade = await story(table('h3h10 i10h10 resign'));
  assert.deepEqual([trade.how, Object.keys(trade.best)], ['By resignation, in 1 move', ['s1']]);
  const drawn = await story(table(`${AROUND} ${AROUND}`));
  assert.deepEqual([drawn.how, drawn.turns], ['The same position three times, after 4 moves', []]);
});

test('a whole match of bots is told from what a spectator sees', async () => {
  const { frame } = await finished(game, 2, 'story-1');
  const told = await story(frame);
  assert.ok(told.how.length > 0 && told.turns.length <= 3);
  for (const m of [...told.turns, ...Object.values(told.best)]) assert.ok(frame.log.some((e) => e.seq === m.seq), 'every moment is in the log');
});
