import assert from 'node:assert/strict';
import { test } from 'node:test';
import { act, checkTutorial, hostOf, lessonOver, playBots, playInLesson, startLesson, startMatch, type Game, type GameHost, type Json, type MatchRecord, type Tutorial } from '@boardgamecommons/core';
import hex from '@boardgamecommons/game-hex';
import { recordLesson } from '../src/local/record-lesson.ts';

const host = hostOf(hex);
const table = { version: 'hex@1.0.0+local', seats: ['s0', 's1'], bots: ['s0'], seed: 'practice', options: { size: 7 } };
const place = (q: number, r: number) => ({ kind: 'place', q, r });

async function play(rules: GameHost, rec: MatchRecord, seat: string, move: Json) {
  const result = await act(rules, rec, seat, { kind: 'move', move, clientMoveId: `local-${rec.seq}` });
  assert.ok(result.ok, result.ok ? '' : result.error);
  return result.rec;
}

async function playHexWinPositions() {
  const positions = [await startMatch(host, table)];
  for (let r = 0; r < 7; r++) {
    positions.push(await play(host, positions.at(-1)!, 's0', place(0, r)));
    if (r < 6) positions.push(await play(host, positions.at(-1)!, 's1', place(1, r)));
  }
  return positions;
}

async function finish(rules: GameHost, tutorial: Tutorial) {
  let lesson = await startLesson(rules, tutorial, 'test');
  while (!lessonOver(lesson)) {
    const result = await playInLesson(rules, lesson, tutorial.steps[lesson.step].moves![0]);
    assert.ok(result.ok, result.ok ? '' : result.error);
    lesson = result.lesson;
  }
  return lesson.rec;
}

test('a saved Kit tutorial reaches the chosen Hex position, including the opening and last bot moves', async () => {
  const positions = await playHexWinPositions();
  const rec = positions.at(-1)!;
  rec.log[1].events.push({ type: 'private-note', visibleTo: ['s0'], summary: 'private text' });
  const before = structuredClone(rec);
  const draft = await recordLesson(host, rec, 5);
  const saved: Tutorial = JSON.parse(JSON.stringify(draft));
  const { steps, ...setup } = saved;
  assert.deepEqual(setup, { seats: 2, you: 's1', seed: 'practice', options: { size: 7 } });
  assert.deepEqual(steps.map(({ text, ...moves }) => moves), [
    { others: [{ seat: 's0', move: place(0, 0) }], moves: [place(1, 0)] },
    { others: [{ seat: 's0', move: place(0, 1) }], moves: [place(1, 1)] },
    { others: [{ seat: 's0', move: place(0, 2) }] },
  ]);
  assert.match(steps[0].text, /place/i);
  assert.doesNotMatch(JSON.stringify(saved), /local-|hex@|private/);
  assert.deepEqual(await checkTutorial(host, saved), { ok: true, steps: 3, endings: 1, problems: [] });
  assert.deepEqual((await finish(host, saved)).state, positions[5].state);
  for (const index of [4, rec.seq]) {
    const lesson = await finish(host, await recordLesson(host, rec, index));
    assert.equal(lesson.seq, index);
    assert.deepEqual(lesson.state, positions[index].state);
  }

  draft.options!.size = 9;
  Object.assign(draft.steps[0].moves![0]!, { q: 6 });
  Object.assign(draft.steps[0].others![0].move!, { r: 6 });
  assert.deepEqual(rec, before);
});

test('only a finished public game with one learner and at least one of their moves can be recorded', async () => {
  const positions = await playHexWinPositions();
  const rec = positions.at(-1)!;
  await assert.rejects(recordLesson(hostOf({ ...hex, publicReplay: false }), rec, 5), /private/i);
  await assert.rejects(recordLesson(host, positions[6], 5), /finish|still in play/i);
  for (const bots of [[], ['s0', 's1'], ['s0', 'unknown']]) await assert.rejects(recordLesson(host, { ...rec, bots }, 5), /player|seat/i);
  for (const index of [0, -1, 2.5, NaN, rec.seq + 1]) await assert.rejects(recordLesson(host, rec, index), /move|position/i);
  await assert.rejects(recordLesson(host, rec, 1), /your own|your moves/i);
});

test('a broken replay cannot produce a checked tutorial, even when the selected moves still play', async () => {
  const rec = (await playHexWinPositions()).at(-1)!;
  const mismatched = structuredClone(rec);
  mismatched.log.at(-2)!.move = place(2, 5);
  await assert.rejects(recordLesson(host, mismatched, 5), /match|replay/i);
  const abandoned = structuredClone(rec);
  abandoned.log[1].kind = 'abandon';
  await assert.rejects(recordLesson(host, abandoned, 5), /left|abandon/i);
  const missing = structuredClone(rec);
  missing.log[2].seq++;
  await assert.rejects(recordLesson(host, missing, 5), /match|replay/i);
});

const tradeTable = { version: 'trade', seats: table.seats, bots: ['s1'], seed: 'trade' };
const offer = { kind: 'offer', label: 'Offer a trade' };
const trade: Game = {
  id: 'trade', name: 'Trade', minSeats: 2, maxSeats: 2,
  setup: () => 'start',
  activeSeats: (state) => state === 'start' ? ['s0'] : state === 'offered' ? ['s1'] : [],
  asking: (state) => state === 'offered',
  getLegalMoves: (state) => state === 'start' ? [offer, 'skip'] : ['pass'],
  applyMove: (state) => ({ ok: true, state: state === 'start' ? 'offered' : 'done', events: [] }),
  computeBotMove: () => 'pass',
  projectView: () => null,
  handleAbandon: (state) => state,
  outcome: (state) => state === 'done' ? { winners: [] } : null,
};

test('a forced answer plays once, and the lesson cannot stop just before it', async () => {
  const rules = hostOf(trade);
  const start = await startMatch(rules, tradeTable);
  const rec = await playBots(rules, await play(rules, start, 's0', offer));
  await assert.rejects(recordLesson(rules, rec, 1), /forced|automatic/i);
  const tutorial = await recordLesson(rules, rec, 2);
  assert.match(tutorial.steps[0].text, /Offer a trade/);
  assert.equal(tutorial.steps[1].others, undefined);
  const end = await finish(rules, tutorial);
  assert.equal(end.seq, 2);
  assert.equal(end.state, 'done');
  const malformed = structuredClone(rec);
  malformed.log[1].seat = 's0';
  await assert.rejects(recordLesson(rules, malformed, 2), /answers|replay/i);
});

test('a group answer with a choice cannot silently turn into a forced reply', async () => {
  const rules = hostOf({ ...trade, getLegalMoves: (state) => state === 'start' ? [offer] : ['pass', 'accept'] });
  const rec = await playBots(rules, await play(rules, await startMatch(rules, tradeTable), 's0', offer));
  await assert.rejects(recordLesson(rules, rec, 2), /group|answer/i);
});

test('a move pattern with two possible endings is refused even when both positions look the same', async () => {
  const rules = hostOf({
    ...trade,
    getLegalMoves: () => [offer, { ...offer, double: true }],
    applyMove: (_state, _seat, move) => ({ ok: true, state: move, events: [] }),
    outcome: (state) => state === 'start' ? null : { winners: [] },
  });
  const rec = await play(rules, await startMatch(rules, tradeTable), 's0', offer);
  await assert.rejects(recordLesson(rules, rec, 1), /more than one position/i);
});
