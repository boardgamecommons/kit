import { test } from 'node:test';
import assert from 'node:assert/strict';
import { isHand, readHand } from '../src/room.ts';

test('a well-made hand is passed on with its own fields and nothing else', () => {
  assert.deepEqual(readHand({ t: 'touch', at: { on: 'stone:6,-3', card: 'Q♠' }, seat: 's3', note: 'x' }), { t: 'touch', at: { on: 'stone:6,-3' } });
  assert.deepEqual(readHand({ t: 'knock', at: { x: 0.12345, y: -0.5, z: 1 } }), { t: 'knock', at: { x: 0.12, y: -0.5 } });
  assert.deepEqual(readHand({ t: 'touch', at: null, more: 1 }), { t: 'touch', at: null });
  assert.deepEqual(readHand({ t: 'wave', at: { on: 'a' } }), { t: 'wave' });
});

test('a thing is named by its kind, and a number, a place or a seat', () => {
  for (const on of ['bag', 'crate:3', 'cell:0,10', 'stone:6,-3', 'seat:s1', 'trick:s12']) assert.deepEqual(readHand({ t: 'touch', at: { on } }), { t: 'touch', at: { on } });
  for (const on of ['i-hold:Q_spades,lead_hearts', 'hand:QS', 'seat:queen', 'cell:1,2,3', 'cell:', 'card:123', 'Bag', 'a:b:1', 'bag:1\n', 'abcdefghijklm']) assert.equal(readHand({ t: 'touch', at: { on } }), null, on);
});

test('anything else is refused', () => {
  const places = [undefined, 'seat:s1', 4, [], {}, { on: '' }, { on: 'a'.repeat(33) }, { on: 'two words' }, { on: '<b>' }, { on: 7 }, { on: null }, { x: 1 }, { x: '0', y: 0 }, { x: 0.9, y: 0.9 }, { x: null, y: 0 }, { x: NaN, y: 0 }];
  for (const at of places) for (const t of ['touch', 'knock']) assert.equal(readHand({ t, at }), null, `${t} ${JSON.stringify(at)}`);
  assert.equal(readHand({ t: 'knock', at: null }), null, 'a knock lands somewhere');
  for (const msg of [null, 'wave', { t: 'move' }, { t: ['wave'] }, {}]) assert.equal(isHand(msg), false);
});

test('a shake says only how hard, a nudge only whom, and a raised hand only who is not to meet it', () => {
  assert.deepEqual(readHand({ t: 'raise', with: 's1' }), { t: 'raise' });
  assert.deepEqual(readHand({ t: 'raise', hides: ['s1', 's1'] }), { t: 'raise', hides: ['s1'] });
  for (const hides of [null, 's1', ['Sam'], [1]]) assert.equal(readHand({ t: 'raise', hides }), null, JSON.stringify(hides));
  assert.deepEqual(readHand({ t: 'shake', power: 0.501, seed: 4 }), { t: 'shake', power: 0.5 });
  assert.deepEqual(readHand({ t: 'shake', power: 900 }), { t: 'shake', power: 1 });
  assert.deepEqual(readHand({ t: 'shake', power: 0 }), { t: 'shake', power: 0.35 });
  assert.deepEqual(readHand({ t: 'nudge', to: 's1', say: 'x' }), { t: 'nudge', to: 's1' });
  for (const power of [undefined, null, '1', NaN, -1]) assert.equal(readHand({ t: 'shake', power }), null, String(power));
  for (const to of [undefined, null, 1, 'Sam', 's1 hurry up', '__proto__']) assert.equal(readHand({ t: 'nudge', to }), null, String(to));
});
