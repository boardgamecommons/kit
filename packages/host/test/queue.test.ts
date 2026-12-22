import { test } from 'node:test';
import assert from 'node:assert/strict';
import { queue } from '../src/queue.ts';

const soon = (ms: number) => new Promise((done) => setTimeout(done, ms));

test('jobs take turns, and one that fails does not stop the next', async () => {
  const inTurn = queue();
  const seen: string[] = [];
  const job = (name: string, fail = false) => inTurn(async () => {
    seen.push(`${name} in`);
    await soon(5);
    seen.push(`${name} out`);
    if (fail) throw new Error(name);
    return name;
  });
  const [a, b, c] = await Promise.allSettled([job('a'), job('b', true), job('c')]);
  assert.deepEqual(seen, ['a in', 'a out', 'b in', 'b out', 'c in', 'c out']);
  assert.deepEqual([a.status, b.status, c.status], ['fulfilled', 'rejected', 'fulfilled']);
});

test('a job that never settles gives up its turn', async () => {
  const inTurn = queue(20);
  void inTurn(() => new Promise(() => {}));
  assert.equal(await inTurn(async () => 'next'), 'next');
});
