// What every Reference game's lesson must hold to, whatever it teaches.
import assert from 'node:assert/strict';
import { checkTutorial, hostOf, playInLesson, startLesson, readOn, type Frame, type Game, type Json, type SeatId, type ToGame, type Tutorial } from '../src/index.ts';
import { jsonEqual } from '../src/rng.ts';

/** The same game with one legal move taken out of its rules. */
export function without(game: Game, seat: SeatId, gone: Json): Game {
  return {
    ...game,
    getLegalMoves: (s, who) => game.getLegalMoves(s, who).filter((m) => who !== seat || !jsonEqual(m, gone)),
    applyMove: (s, who, m, rng) => (who === seat && jsonEqual(m, gone) ? { ok: false, error: 'That move is gone.' } : game.applyMove(s, who, m, rng)),
  };
}

/** The table at each step, always following the first move that counts. */
export async function lessonFrames(game: Game, tutorial: Tutorial): Promise<Frame[]> {
  const frames: Frame[] = [];
  const result = await checkTutorial(hostOf(game), tutorial, (frame, _, i) => void (frames[i] ??= frame));
  assert.deepEqual(result.problems, []);
  return frames;
}

/** Plays the lesson through, finds everything it points at on both layouts of the table, and takes away each move it teaches in turn. */
export async function holdsUp(game: Game, tutorial: Tutorial, model: (msg: ToGame, narrow: boolean, local: null) => { items: { id: string; move?: Json; select?: string }[] }): Promise<void> {
  const host = hostOf(game);
  const result = await checkTutorial(host, tutorial, (frame, step, i) => {
    for (const narrow of [false, true]) {
      const { items } = model({ t: 'frame', frame, pending: null }, narrow, null);
      const ids = new Set(items.map((x) => x.id));
      for (const id of step.point ?? []) assert.ok(ids.has(id) || step.moves, `step ${i + 1} points at ${id}, which is not on the table`);
      if (step.moves) assert.ok(items.some((x) => (step.show ?? step.point)?.includes(x.id) && (x.move !== undefined || x.select !== undefined)), `step ${i + 1}: nothing it shows can be pressed`);
    }
  });
  assert.deepEqual(result.problems, []);

  // One way through, taking away the move it makes at each step. Where another move also counts, that one goes too.
  let lesson = await startLesson(host, tutorial, 'test');
  const you = tutorial.you ?? 's0';
  let tried = 0;
  for (const [i, step] of tutorial.steps.slice(0, -1).entries()) {
    for (const { seat, move } of step.others ?? []) assert.equal((await checkTutorial(hostOf(without(game, seat, move)), tutorial)).ok, false, `step ${i + 1}: ${seat} can no longer play ${JSON.stringify(move)}`);
    let next = step.moves ? undefined : await readOn(host, lesson);
    if (step.moves) {
      let fewer = game;
      for (const move of (await host.view(lesson.rec.state, you)).legalMoves) {
        const played = await playInLesson(host, lesson, move);
        if (!played.ok) continue;
        fewer = without(fewer, you, move);
        next ??= played;
      }
      const broken = await checkTutorial(hostOf(fewer), tutorial);
      assert.equal(broken.ok, false, `step ${i + 1}: the check passes with its moves gone`);
      tried++;
    }
    assert.ok(next?.ok, `step ${i + 1} leads on`);
    lesson = next.lesson;
  }
  assert.ok(tried > 0, 'the lesson has something to play');
}
