import { test } from 'node:test';
import assert from 'node:assert/strict';
import { describeEvent } from '../ui/events.ts';

const seatNames = { s0: 'You', s1: 'Maya' };

test('Terraces describeEvent formats tile placements with 1-based coordinates and draw events', () => {
  assert.equal(
    describeEvent({ type: 'terraces.place', seat: 's0', tile: 't-14', tileKind: 'vine', x: 3, y: 2, points: 2 }, seatNames),
    'placed Vine at Row 3, Column 4 (+2 pts)',
  );
  assert.equal(
    describeEvent({ type: 'terraces.place', seat: 's1', tile: 't-0', tileKind: 'herb', x: 0, y: 0, points: 1 }, seatNames),
    'placed Herb at Row 1, Column 1 (+1 pt)',
  );
  assert.equal(describeEvent({ type: 'terraces.draw', seat: 's0', drew: 1 }, seatNames), 'drew a tile');
  assert.equal(describeEvent({ type: 'terraces.draw', seat: 's0', drew: 0 }, seatNames), 'ended turn (bag empty)');
  assert.equal(describeEvent({ type: 'terraces.drew', seat: 's0', tile: 't-1', tileKind: 'bloom' }, seatNames), 'received Bloom');
  assert.equal(describeEvent({ type: 'turn-timeout', seat: 's0' }, seatNames), null);
});
