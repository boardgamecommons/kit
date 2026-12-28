import {
  TUTORIAL_TEXT_MAX, applyEntry, checkTutorial, lessonOver, playInLesson, startLesson, startMatch, stateHash,
  type GameHost, type Json, type MatchRecord, type Tutorial, type TutorialStep,
} from '@boardgamecommons/core';
import { describe } from '../log.ts';

function prompt(move: Json): string {
  const fields = move && typeof move === 'object' && !Array.isArray(move) ? move : { value: move };
  const { kind, label, ...details } = fields;
  if (typeof label === 'string' && label.trim()) return label.trim().slice(0, TUTORIAL_TEXT_MAX);
  const text = describe({ ...details, type: typeof kind === 'string' ? kind : 'play' }, '', String).trim();
  return text ? (text[0].toUpperCase() + text.slice(1)).slice(0, TUTORIAL_TEXT_MAX) : 'Play the recorded move.';
}

/** A position counts log entries, including the last move shown in the replay. */
export async function recordLesson(host: GameHost, rec: MatchRecord, moveIndex: number): Promise<Tutorial> {
  const status = await host.status(rec.state);
  if (status.publicReplay === false) throw new Error('This game keeps its replay private.');
  if (!status.outcome || rec.held || rec.hold) throw new Error('Finish the game before making a lesson.');
  if (!Number.isInteger(moveIndex) || moveIndex < 1 || moveIndex > rec.log.length) throw new Error('Choose a move in the replay.');
  const players = rec.seats.filter((seat) => !rec.bots.includes(seat));
  if (players.length !== 1 || rec.bots.length !== rec.seats.length - 1 || rec.seats.some((s, i) => s !== `s${i}`)) {
    throw new Error('A lesson needs a practice game with one player and bots in the other seats.');
  }
  const [you] = players;
  const steps: TutorialStep[] = [];
  let others: NonNullable<TutorialStep['others']> = [];
  let { state } = await startMatch(host, rec);
  let selectedStateHash = '';
  for (const [i, entry] of rec.log.entries()) {
    const { seat, move, kind = 'move' } = entry;
    if (entry.seq !== i + 1) throw new Error('The replay moves are out of order.');
    if (kind === 'abandon') throw new Error('A lesson cannot use a game where a player left.');
    if (kind === 'answers') {
      const question = await host.status(state);
      if (!question.asking || seat !== '' || !Array.isArray(move) || move.length !== question.activeSeats.length ||
          !move.every((a, n) => a && typeof a === 'object' && 'seat' in a && a.seat === question.activeSeats[n] && 'move' in a)) {
        throw new Error('The answers do not match the replay.');
      }
      if (i < moveIndex && question.choosing?.length) throw new Error('Choose a position before the group answer. Only forced answers can be recorded.');
    } else if (kind !== 'move' || !rec.seats.includes(seat)) {
      throw new Error('The replay contains an unsupported move.');
    } else if (i < moveIndex) {
      if (seat === you) {
        steps.push({ text: prompt(move), moves: [move], ...(others.length ? { others } : {}) });
        others = [];
      } else {
        others.push({ seat, move });
      }
    }
    state = await applyEntry(host, state, rec.seed, entry);
    if (i + 1 === moveIndex) selectedStateHash = stateHash(state);
  }
  if (rec.seq !== rec.log.length || stateHash(state) !== stateHash(rec.state)) throw new Error('The replay does not match the finished game.');
  if (!steps.length) throw new Error('Choose a position after at least one of your own moves.');
  steps.push({ text: 'You reached the selected position.', ...(others.length ? { others } : {}) });

  const tutorial: Tutorial = structuredClone({ seats: rec.seats.length, you, seed: rec.seed, ...(rec.options ? { options: rec.options } : {}), steps });
  const check = await checkTutorial(host, tutorial);
  if (!check.ok) throw new Error(check.problems[0]);
  if (check.endings !== 1) throw new Error('This lesson can reach more than one position. Choose another move.');

  let lesson = await startLesson(host, tutorial, rec.version);
  while (!lessonOver(lesson)) {
    const result = await playInLesson(host, lesson, tutorial.steps[lesson.step].moves![0]);
    if (!result.ok) throw new Error(result.error);
    lesson = result.lesson;
  }
  if (lesson.rec.seq !== moveIndex || stateHash(lesson.rec.state) !== selectedStateHash) {
    throw new Error('The lesson cannot stop at this position. Choose another move after any forced answers.');
  }
  return tutorial;
}
