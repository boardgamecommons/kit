import { test } from 'node:test';
import assert from 'node:assert/strict';
import { pointFocus, showing } from '../src/point.ts';
import type { Item } from '../src/scene.ts';

const card = (id: string, x: number, more: Partial<Item> = {}): Item => ({ id, kind: 'card', x, y: 0, w: 100, h: 140, label: id, ...more });

test('the keyboard goes to the first thing named that can be pressed and is not chosen yet', () => {
  const items = [card('a', 0), card('b', 0, { select: 'b', selected: true }), card('c', 0, { move: 1 })];
  assert.equal(pointFocus(items, ['a', 'b', 'c'])?.id, 'c');
  assert.equal(pointFocus(items, ['a', 'b'])?.id, 'b', 'a chosen one, when there is nothing else');
  assert.equal(pointFocus(items, ['a', 'gone']), undefined);
});

test('a ring goes round the part of a card that shows', () => {
  const items = [card('a', 0), card('b', 40), card('c', 80), card('far', 60, { y: 200 })];
  assert.deepEqual(items.map((i) => showing(items, i).w), [40, 40, 100, 100]);
});
