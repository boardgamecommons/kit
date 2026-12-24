// Players who enlarge their text get the same table with room made for the words.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { arrange } from '../src/arrange.ts';
import type { Label } from '../src/scene.ts';

const scene = { width: 400, height: 300 };
const name: Label = { id: 'name', x: 200, y: 100, text: 'Greta', size: 20 };
const score: Label = { id: 'score', x: 200, y: 128, text: '12', size: 30, look: 'strong' };
const measure = (l: Label) => l.text.length * 0.6;

test('ordinary text stays exactly where the model put it', () => {
  assert.deepEqual(arrange(scene, [name, score], 1, measure), [name, score]);
});

test('enlarged words part instead of lying over each other', () => {
  const [a, b] = arrange(scene, [name, score], 2, measure);
  assert.deepEqual([a.size, b.size], [40, 60]);
  assert.ok(b.y - a.y >= a.size * 0.47 + b.size * 0.37, `${b.y - a.y} apart`);
  const [top, foot] = [a.y - a.size * 0.48, b.y + b.size * 0.38];
  assert.equal(Math.round(top + foot), name.y + score.y, 'about the middle they shared');
});

test('labels side by side keep their line, and none leaves the table', () => {
  const [left, right] = arrange(scene, [{ ...name, x: 60 }, { ...name, id: 'far', x: 390, align: 'start' }], 2, measure);
  assert.equal(left.y, right.y);
  assert.ok(right.x + measure(name) * 40 <= scene.width);
});

test('at the edge of the table the words further in make the room', () => {
  const [a, b] = arrange(scene, [{ ...name, y: 262 }, { ...score, y: 285 }], 2, measure);
  assert.ok(b.y + 60 * 0.38 <= scene.height);
  assert.ok(b.y - a.y >= a.size * 0.479 + b.size * 0.379, `${b.y - a.y} apart`);
});

test('words that no longer fit give way to their short form', () => {
  const l: Label = { ...name, fit: 80, short: 'Gr' };
  assert.equal(arrange(scene, [l], 1, measure)[0].text, 'Greta');
  assert.equal(arrange(scene, [l], 2, measure)[0].text, 'Gr');
});

test('words printed on a piece grow only as far as it allows, and neither move nor push anything', () => {
  const bids = ['1', '2'].map((text, i) => ({ id: text, x: 30 + i * 58, y: 200, text: `${text}NT`, size: 16, within: { w: 50, h: 38 } }));
  const wide = (l: Label) => l.text.length * 0.7;
  assert.deepEqual(arrange(scene, bids, 1, wide).map((l) => [l.x, l.y, l.size]), [[30, 200, 16], [88, 200, 16]]);
  const big = arrange(scene, [...bids, { ...name, y: 200 }], 2, wide);
  assert.deepEqual(big.slice(0, 2).map((l) => [l.x, l.y]), [[30, 200], [88, 200]]);
  assert.ok(big[0].size > 16 && wide(big[0]) * big[0].size <= 50.01);
  assert.equal(big[2].y, 200);
});
