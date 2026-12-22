import { test } from 'node:test';
import assert from 'node:assert/strict';
import type { ToGame } from '@boardgamecommons/core';
import { answered, keeping, type Decision } from '../src/kept.ts';

/** Shows each message in turn, as the table does, and says which move waits on each. */
function play(...frames: [Partial<ToGame>, Decision][]) {
  let was: Decision;
  return frames.map(([sent, now]) => {
    const shown = keeping(was, { t: 'frame', pending: null, ...sent } as ToGame, now);
    was = answered(shown, now);
    return shown.pending;
  });
}

test('a rival choosing leaves your unconfirmed choice waiting, however many do', () => {
  assert.deepEqual(play([{ pending: 'rock' }, 1], [{ lapsed: 'rock' }, 1], [{ lapsed: 'rock' }, 1]), ['rock', 'rock', 'rock']);
});

test('a new round with the same moves starts empty, and stays empty', () => {
  assert.deepEqual(play([{ pending: 'rock' }, 1], [{ lapsed: 'rock' }, 2], [{ lapsed: 'rock' }, 2]), ['rock', null, null]);
});

test('it goes when the shell no longer offers it, or the game names no decision', () => {
  assert.deepEqual(play([{ pending: 'rock' }, 1], [{}, 1], [{ lapsed: 'rock' }, 1]), ['rock', null, null]);
  assert.deepEqual(play([{ pending: 'rock' }, undefined], [{ lapsed: 'rock' }, undefined]), ['rock', null]);
});
