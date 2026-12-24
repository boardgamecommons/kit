import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { hostOf, playInLesson, startLesson, type Tutorial } from '@boardgamecommons/core';
import { holdsUp, lessonFrames } from '../../../core/test/lesson.ts';
import { loadUi } from '../../hex/test/load-model.ts';
import game, { worth, type State } from '../src/index.ts';

const tutorial = JSON.parse(readFileSync(join(import.meta.dirname, '../tutorial.json'), 'utf8')) as Tutorial;
const { model, aimOf } = await loadUi(join(import.meta.dirname, '../ui/model.ts'));

test('the lesson plays through, points at what is there, and fails once a move it teaches is gone', () => holdsUp(game, tutorial, model));

test('it opens with a rival disc in the 15 ring, and the aim that pressing it gives hits it', async () => {
  const [frame] = await lessonFrames(game, tutorial);
  const { discs } = frame.view as unknown as State;
  assert.deepEqual(discs.map((d) => [d.id, worth(d)]), [['disc:0', 15]]);
  const pressed = model({ t: 'frame', frame, pending: null }, false, null).items.find((i: { id: string }) => i.id === 'disc:0').select;
  const { from, angle, power } = aimOf(frame, pressed);
  const host = hostOf(game);
  const next = await playInLesson(host, await startLesson(host, tutorial, 'test'), { kind: 'flick', from, angle, power });
  assert.ok(next.ok);
  const flicked = next.lesson.rec.log.flatMap((e) => e.events).filter((e) => e.type === 'flicked' && e.seat === 's1');
  assert.equal(flicked[0].hit, true);
});

test('a flick of the learner’s own leads on from anywhere on the line', async () => {
  const host = hostOf(game);
  for (const [k, from] of [-4200, -2000, 0, 2000, 4200].entries())
    for (const angle of [-3000, -400, 0, 400, 3000]) {
      const lesson = await startLesson(host, tutorial, 'test');
      const res = await playInLesson(host, lesson, { kind: 'flick', from, angle, power: 8 + k * 20 });
      assert.ok(res.ok, `${from} ${angle}: ${res.ok ? '' : res.error}`);
    }
});
