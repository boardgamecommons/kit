// The turn alarm can fire while another room operation holds the queue. Its job runs after that operation
// commits and resets the clock, so it must not time out the turn that has only just started.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { api, createTable, join, push, root, Seat, withStack } from '../../../checks/lib.ts';
import { LAPS } from '../../../checks/fixtures/relay/src/index.ts';

const timeouts = async (stack: Parameters<Parameters<typeof withStack>[0]>[0], tableId: string) =>
  (await api(stack, 'GET', `/api/v1/tables/${tableId}/log`)).body.log
    .filter((e: any) => e.events.some((ev: any) => ev.type === 'turn-timeout')).length;

test('an alarm queued behind a move does not time out the next turn', async () => {
  await withStack(async (stack) => {
    const { linkToken } = await push(stack, `${root}/checks/fixtures/relay`);
    const { tableId } = await createTable(stack, linkToken, 2, [1], { turnSeconds: 1 });
    const { token } = await join(stack, tableId, 'runner');
    const seat = new Seat(stack, tableId, token);
    const first = await seat.connect();
    const started = Date.now();
    seat.send({ t: 'move', move: 'go', clientMoveId: 'go' });
    await seat.frameAtLeast(first.seq + 1 + LAPS, 30_000);
    const held = Date.now() - started;
    assert.ok(held > 1200, `the bot laps held the room ${held} ms; raise LAPS so the 1 s alarm fires mid-move`);

    // The move reset the clock to a fresh second, so nothing may time out yet.
    await new Promise((r) => setTimeout(r, 300));
    assert.equal(await timeouts(stack, tableId), 0, 'a stale alarm timed out the turn that had just begun');

    // The fresh clock still fires.
    let fired = 0;
    for (let i = 0; i < 40 && !fired; i++) {
      await new Promise((r) => setTimeout(r, 250));
      fired = await timeouts(stack, tableId);
    }
    assert.ok(fired > 0, 'the reset turn clock fired');
    seat.close();
  });
});
