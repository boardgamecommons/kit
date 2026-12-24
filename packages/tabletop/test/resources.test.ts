import { test } from 'node:test';
import assert from 'node:assert/strict';
import { resources, trade } from '../src/index.ts';

test('resources tracks pools immutably and checks affordability', () => {
  const base = resources.create(['wood', 'brick', 'wheat'], 1);
  assert.equal(resources.total(base), 3);
  assert.equal(resources.nonEmpty(base), true);
  assert.equal(resources.canAfford(base, { wood: 1, brick: 1 }), true);
  assert.equal(resources.canAfford(base, { wood: 2 }), false);

  const richer = resources.add(base, { wood: 2, ore: 1 });
  assert.equal(base.wood, 1);
  assert.equal(richer.wood, 3);
  assert.equal(richer.ore, 1);

  const spent = resources.sub(richer, { wood: 2, ore: 1 });
  assert.equal(spent.wood, 1);
  assert.equal(spent.ore, 0);
  assert.throws(() => resources.sub(base, { wood: 2 }), /insufficient/);
});

test('trade validates, declines and settles player-to-player offers atomically', () => {
  const pools = {
    s0: resources.create(['wood', 'brick', 'sheep'], 0),
    s1: resources.create(['wood', 'brick', 'sheep'], 0),
    s2: resources.create(['wood', 'brick', 'sheep'], 0),
  };
  pools.s0 = resources.add(pools.s0, { wood: 2 });
  pools.s1 = resources.add(pools.s1, { brick: 1 });

  const offer = trade.create('t1', 's0', { wood: 2 }, { brick: 1 });
  assert.equal(trade.canAccept(offer, 's0', pools), false, 'proposer cannot accept own trade');
  assert.equal(trade.canAccept(offer, 's1', pools), true);
  assert.equal(trade.canAccept(offer, 's2', pools), false, 's2 lacks brick');

  const declined = trade.decline(offer, 's1');
  assert.equal(trade.canAccept(declined, 's1', pools), false);

  const settled = trade.settle(offer, 's1', pools);
  assert.equal(settled.s0.wood, 0);
  assert.equal(settled.s0.brick, 1);
  assert.equal(settled.s1.wood, 2);
  assert.equal(settled.s1.brick, 0);
  assert.throws(() => trade.create('bad', 's0', {}, { brick: 1 }), /at least one/);
});
