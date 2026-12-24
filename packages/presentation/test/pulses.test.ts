import assert from 'node:assert/strict';
import { test } from 'node:test';
import { KNOCK_MS } from '../src/hands/hands.ts';
import { PULSES, pulses, type Moment } from '../src/pulses.ts';

const moments = Object.keys(PULSES) as Moment[];

test('no vibration is long enough to buzz, even when strong', () => {
  for (const m of moments) for (const setting of [undefined, 'light', 'strong']) for (const [i, ms] of pulses(m, setting)!.entries()) if (i % 2 === 0) assert.ok(ms >= 8 && ms <= 40, `${m} ${setting}: ${ms} ms`);
});

test('strong lengthens the pulses and leaves the gaps', () => {
  assert.deepEqual(pulses('refuse', 'strong'), [25, 60, 25]);
  assert.deepEqual(pulses('refuse', undefined), PULSES.refuse);
});

test('off is no vibration at all', () => {
  for (const m of moments) assert.equal(pulses(m, 'off'), null);
});

test('both raps of a knock are felt as the hand comes down, and somebody else’s are lighter', () => {
  for (const m of ['knock', 'their-knock'] as const) assert.equal(PULSES[m][0] + PULSES[m][1], KNOCK_MS / 2, m);
  assert.ok(PULSES['their-knock'][0] < PULSES.knock[0]);
});
