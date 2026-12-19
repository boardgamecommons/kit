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

test('MatchRoom attaches turnDeadlineMs and serverNowMs on timed tables and clears on completion', async () => {
  await withStack(async (stack) => {
    const { linkToken } = await push(stack, `${root}/packages/games/hex`);

    // 1. Timed table: WS and spectate frames include turnDeadlineMs and serverNowMs.
    const timed = await createTable(stack, linkToken, 2, [1], { turnSeconds: 120 });
    const { token } = await join(stack, timed.tableId, 'alice');
    const seat = new Seat(stack, timed.tableId, token);
    const before = Date.now();
    const frame = await seat.connect();
    assert.equal(typeof frame.serverNowMs, 'number', 'WS frame includes serverNowMs');
    assert.equal(typeof frame.turnDeadlineMs, 'number', 'WS frame includes turnDeadlineMs');
    const rem = frame.turnDeadlineMs! - frame.serverNowMs!;
    assert.ok(rem > 100_000 && rem <= 120_500, `remaining time ${rem}ms is within expected 120s window`);
    assert.ok(Math.abs(frame.serverNowMs! - before) < 10_000, 'serverNowMs is close to current time');

    const pub = await api(stack, 'GET', `/api/v1/tables/${timed.tableId}/public-frame`);
    assert.equal(pub.status, 200);
    assert.equal(typeof pub.body.serverNowMs, 'number', 'spectate frame includes serverNowMs');
    assert.equal(pub.body.turnDeadlineMs, frame.turnDeadlineMs, 'spectate frame shares the same turnDeadlineMs');

    // Making a move resets turnDeadlineMs forward.
    await new Promise((r) => setTimeout(r, 30));
    const move = frame.legalMoves[0];
    seat.send({ t: 'move', move, clientMoveId: 'm1' });
    const next = await seat.frameAtLeast(frame.seq + 1);
    assert.equal(typeof next.turnDeadlineMs, 'number');
    assert.ok(next.turnDeadlineMs! >= frame.turnDeadlineMs!, 'turnDeadlineMs advances on new turn');
    seat.close();

    // 2. Untimed table: serverNowMs and turnDeadlineMs are omitted so untimed frames stay deterministic.
    const untimed = await createTable(stack, linkToken, 2, [1]);
    const uJoin = await join(stack, untimed.tableId, 'bob');
    const uSeat = new Seat(stack, untimed.tableId, uJoin.token);
    const uFrame = await uSeat.connect();
    assert.equal(uFrame.serverNowMs, undefined, 'untimed table omits serverNowMs');
    assert.equal(uFrame.turnDeadlineMs, undefined, 'untimed table omits turnDeadlineMs');
    uSeat.close();
  });
});
