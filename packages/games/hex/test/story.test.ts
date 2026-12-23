import { test } from 'node:test';
import assert from 'node:assert/strict';
import { join } from 'node:path';
import type { Frame, GameStory } from '@boardgamecommons/core';
import { finished } from '../../../core/test/finished.ts';
import { loadUi } from '../../hex/test/load-model.ts';
import game from '../src/index.ts';

const ui = await loadUi(join(import.meta.dirname, '../ui/story.ts'));
const story = ui.story as (frame: Frame) => GameStory | Promise<GameStory>;

/** A 5×5 board from rows of `0`, `1` and `.`, each row half a cell further right than the one above. */
const board = (...rows: string[]) => Int8Array.from(rows.join('').replaceAll(' ', ''), (c) => (c === '.' ? -1 : Number(c)));
const certain = ui.certain as (cells: Int8Array, n: number, side: 0 | 1) => boolean;

test('a Hex match from a fixed seed tells how it was won, what swung it and everyone at their best', async () => {
  const { frame } = await finished(game, 2, 'story-1');
  assert.deepEqual(frame.outcome, { winners: ['s0'] });
  assert.deepEqual(await story(frame), {
    how: 'A chain of 12 from top to bottom, on stone 45',
    turns: [
      { seq: 77, text: '{s0} played D3: odds 39% to 65%' },
      { seq: 86, text: '{s1} played F2: odds 19% to 39%' },
      { seq: 89, text: '{s0} played E1 and completed the join' },
    ],
    best: { s0: { seq: 89, text: 'Played E1 and completed the join' }, s1: { seq: 86, text: 'Played F2: odds 19% to 39%' } },
  });
});

test('a chain of bridges is certain, and one that can be cut is not', () => {
  // Two bridges and a bridge to each edge, no two sharing a cell.
  const chain = board('. . . . .', '. . . 0 .', '. . . . .', '. . 0 . .', '. . . . .');
  assert.ok(certain(chain, 5, 0));
  assert.ok(!certain(chain, 5, 1));
  // Take one cell of a gap and it can be cut there.
  const cut = Int8Array.from(chain);
  cut[2 * 5 + 2] = 1;
  assert.ok(!certain(cut, 5, 0));
  // The same shape turned on its side joins left to right.
  assert.ok(certain(board('. . . . .', '. . . . .', '. . . 1 .', '. 1 . . .', '. . . . .'), 5, 1));
  assert.ok(!certain(board('. . . . .', '. . . . .', '. . 0 . .', '. . . . .', '. . . . .'), 5, 0));
});

test('nobody can stop a join it calls certain: whichever cell is taken, the other closes the gap', () => {
  // Random boards; the side that is certain answers every intrusion, and always joins.
  let tried = 0;
  for (let k = 1; k < 4000 && tried < 60; k++) {
    let x = k * 7919;
    const roll = () => (x = (x * 48271) % 2147483647) / 2147483647;
    const cells = Int8Array.from({ length: 25 }, () => (roll() < 0.62 ? -1 : roll() < 0.6 ? 0 : 1));
    if (!certain(cells, 5, 0)) continue;
    tried++;
    const lost = (now: Int8Array): boolean =>
      now.some((c, i) => {
        if (c !== -1) return false;
        const after = Int8Array.from(now);
        after[i] = 1;
        if (certain(after, 5, 0)) return false; // still certain with no answer needed
        // One answer must make it certain again.
        return !after.some((d, j) => {
          if (d !== -1) return false;
          const reply = Int8Array.from(after);
          reply[j] = 0;
          return certain(reply, 5, 0) && !lost(reply);
        });
      });
    assert.ok(!lost(cells), `board ${k} was cut`);
  }
  assert.ok(tried >= 30, `only ${tried} boards were certain`);
});
