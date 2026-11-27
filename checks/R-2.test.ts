// R-2: creator rules run in a sandbox with no network, a CPU cap per move and a memory cap.
// Acceptance: an injected infinite loop and a memory bomb are killed without touching other rooms.
// checks/fixtures/hostile is a pushed creator game whose moves attack the sandbox.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { Seat, createTable, join, push, root, withStack } from './lib.ts';

async function seated(stack: any, linkToken: string) {
  const { tableId } = await createTable(stack, linkToken, 2);
  const a = new Seat(stack, tableId, (await join(stack, tableId, 'a')).token);
  const b = new Seat(stack, tableId, (await join(stack, tableId, 'b')).token);
  const fa = await a.connect();
  await b.connect();
  return { a, b, frame: fa };
}

async function move(seat: Seat, kind: string, id: string) {
  const before = seat.latestFrame()!.seq;
  const started = Date.now();
  seat.send({ t: 'move', move: { kind }, clientMoveId: id });
  const m = await seat.next((x) => (x.t === 'frame' && x.frame.seq > before) || (x.t === 'error' && x.clientMoveId === id), 10_000);
  return { m, ms: Date.now() - started };
}

for (const attack of ['loop', 'memory', 'stack']) {
  test(`a ${attack} attack is killed and refused while a neighbouring room keeps playing`, async () => {
    await withStack(async (stack) => {
      const { linkToken } = await push(stack, `${root}/checks/fixtures/hostile`);
      const victim = await seated(stack, linkToken);
      const neighbour = await seated(stack, linkToken);
      const attackRun = move(victim.a, attack, `atk-${attack}`);
      const neighbourMs: number[] = [];
      for (let i = 0; i < 6; i++) {
        const mover = i % 2 === 0 ? neighbour.a : neighbour.b;
        const r = await move(mover, 'ok', `n-${i}`);
        assert.equal(r.m.t, 'frame', `neighbour move ${i} failed: ${JSON.stringify(r.m)}`);
        neighbourMs.push(r.ms);
        await (i % 2 === 0 ? neighbour.b : neighbour.a).frameAtLeast((r.m as any).frame.seq);
      }
      const killed = await attackRun;
      assert.equal(killed.m.t, 'error', 'the attack move is refused');
      assert.match((killed.m as any).error, /limit|time|memory|stack/i);
      assert.ok(killed.ms < 2000, `killed in ${killed.ms} ms`);
      console.log(`${attack}: killed in ${killed.ms} ms; neighbour moves ${neighbourMs.join(', ')} ms`);
      assert.ok(Math.max(...neighbourMs) < 1000, 'neighbour stayed responsive');
      // The attacked room itself survives and accepts a normal move.
      const after = await move(victim.a, 'ok', 'after');
      assert.equal(after.m.t, 'frame');
      for (const s of [victim.a, victim.b, neighbour.a, neighbour.b]) s.close();
    });
  });
}

test('creator rules see no network, no host process and no clock', async () => {
  await withStack(async (stack) => {
    const { linkToken } = await push(stack, `${root}/checks/fixtures/hostile`);
    const { a } = await seated(stack, linkToken);
    const r = await move(a, 'probe', 'probe');
    assert.equal(r.m.t, 'frame');
    const probe = ((r.m as any).frame.view as any).probe;
    assert.deepEqual(probe, { fetch: 'undefined', WebSocket: 'undefined', XMLHttpRequest: 'undefined', process: 'undefined', require: 'undefined', Date: 'undefined' });
    a.close();
  });
});
