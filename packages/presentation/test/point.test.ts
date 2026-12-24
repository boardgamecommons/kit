import { test } from 'node:test';
import assert from 'node:assert/strict';
import { pointFocus, showing, towards } from '../src/point.ts';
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

test('an arrow key goes to the nearest thing that way that can be pressed', () => {
  const at = (id: string, x: number, y: number, more: Partial<Item> = { move: id }): Item => ({ id, kind: 'point', x, y, w: 10, h: 10, label: id, ...more });
  const grid = ['a', 'b', 'c'].flatMap((row, y) => [0, 1, 2].map((x) => at(`${row}${x}`, x * 10, y * 10)));
  const items = [...grid, at('pass', 60, 25), at('plate', 0, 40, {})];
  const from = (id: string, key: string) => towards(items, items.find((i) => i.id === id)!, key)?.id ?? null;
  assert.deepEqual([from('b1', 'ArrowLeft'), from('b1', 'ArrowRight'), from('b1', 'ArrowUp'), from('b1', 'ArrowDown')], ['b0', 'b2', 'a1', 'c1']);
  assert.equal(from('c2', 'ArrowRight'), 'pass', 'off the board to what is beside it');
  assert.equal(from('pass', 'ArrowLeft'), 'c2');
  assert.equal(from('c0', 'ArrowDown'), null, 'nothing below can be pressed');
  assert.equal(from('a0', 'Enter'), null);
});
