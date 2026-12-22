// Self-leave and clock-gated AFK expulsion in MatchRoom + HTTP API.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { api, createTable, join, push, root, Seat, withStack } from '../../../checks/lib.ts';

test('voluntary leave converts seat to bot, revokes leaving socket, advances game, and broadcasts', async () => {
  await withStack(async (stack) => {
    const { linkToken } = await push(stack, `${root}/packages/games/hex`);
    const { tableId } = await createTable(stack, linkToken, 2, []);
    const s0 = await join(stack, tableId, 'Alex');
    const s1 = await join(stack, tableId, 'Jordan');
    assert.equal(s0.seat, 's0');
    assert.equal(s1.seat, 's1');

    const ws0 = new Seat(stack, tableId, s0.token);
    const ws1 = new Seat(stack, tableId, s1.token);
    const f0 = await ws0.connect();
    await ws1.connect();
    assert.deepEqual(f0.bots, []);

    // Mint a reclaim token for s0 before leaving to verify it is invalidated on bot takeover.
    const preReclaim = await api(stack, 'POST', `/api/v1/tables/${tableId}/reclaim-token`, { token: s0.token });
    assert.equal(preReclaim.status, 200);

    let s1Disconnected = false;
    ws1.ws.addEventListener('close', () => { s1Disconnected = true; });

    const leftRevoked = ws0.next((m) => m.t === 'revoked');
    const left = await api(stack, 'POST', `/api/v1/tables/${tableId}/leave`, { token: s0.token });
    assert.equal(left.status, 200);
    assert.ok(left.body.bots.includes('s0'));
    const leftMsg = await leftRevoked;
    assert.equal(leftMsg.t, 'revoked');
    assert.equal(leftMsg.kind, 'bot_takeover');

    // The departed token opens nothing now, and the table says so to whoever holds it.
    const asked = async (token: string) => (await (await fetch(`${stack.apiUrl}/api/v1/tables/${tableId}`, { headers: { authorization: `Bearer ${token}` } })).json() as any).seat;
    assert.equal(await asked(s0.token), null);
    assert.equal(await asked(s1.token), 's1');

    // Departed host s0 is blocked from reissuing s1, minting/redeeming reclaim links, or calling seat REST endpoints.
    assert.equal((await api(stack, 'POST', `/api/v1/tables/${tableId}/seats/s1/reissue`, { token: s0.token })).status, 403);
    assert.equal((await api(stack, 'POST', `/api/v1/tables/${tableId}/reclaim-token`, { token: s0.token })).status, 403);
    assert.equal((await api(stack, 'POST', `/api/v1/tables/${tableId}/reclaim`, { token: preReclaim.body.reclaimToken })).status, 403);
    assert.equal((await api(stack, 'POST', `/api/v1/tables/${tableId}/reports`, { token: s0.token, category: 'other', note: 'probe' })).status, 403);
    assert.equal((await api(stack, 'POST', `/api/v1/tables/${tableId}/feedback`, { token: s0.token, rating: 1 })).status, 403);
    assert.equal((await api(stack, 'POST', `/api/v1/tables/${tableId}/rematch`, { token: s0.token })).status, 403);
    assert.equal(s1Disconnected, false, 's1 must not be disconnected by departed host');

    // Remaining player receives updated frame with s0 as a bot and s0's turn played by the bot.
    const next1 = await ws1.frameAtLeast(f0.seq + 2, 10_000);
    assert.ok(next1.bots.includes('s0'));
    assert.ok(next1.activeSeats.includes('s1'));

    // Table metadata also reflects s0 as a bot and includes gameName.
    const info = await api(stack, 'GET', `/api/v1/tables/${tableId}`);
    assert.equal(info.status, 200);
    assert.equal(info.body.gameName, 'Hex');
    assert.equal(info.body.seats[0].bot, true);
    assert.equal(info.body.seats[0].nickname, 'Alex');

    ws0.close();
    ws1.close();
  });
});

test('expel is clock-gated (409 before timeout, 200 after alarm fires) and converts AFK seat to bot', async () => {
  await withStack(async (stack) => {
    const { linkToken } = await push(stack, `${root}/packages/games/hex`);
    const { tableId } = await createTable(stack, linkToken, 2, [], { turnSeconds: 1 });
    const s0 = await join(stack, tableId, 'Alex');
    const s1 = await join(stack, tableId, 'Jordan');

    const ws0 = new Seat(stack, tableId, s0.token);
    const ws1 = new Seat(stack, tableId, s1.token);
    const f0 = await ws0.connect();
    await ws1.connect();

    const preReclaim = await api(stack, 'POST', `/api/v1/tables/${tableId}/reclaim-token`, { token: s0.token });
    assert.equal(preReclaim.status, 200);

    // Before any timeout, expelling s0 must return HTTP 409 and leave match unchanged.
    const early = await api(stack, 'POST', `/api/v1/tables/${tableId}/expel`, { token: s1.token, seat: 's0' });
    assert.equal(early.status, 409);

    // Wait for s0's turn clock to expire via alarm().
    let timedOutFrame = f0;
    for (let i = 0; i < 40; i++) {
      const f = await api(stack, 'GET', `/api/v1/tables/${tableId}/public-frame`);
      if (f.body.timedOutSeats?.includes('s0')) {
        timedOutFrame = f.body;
        break;
      }
      await new Promise((r) => setTimeout(r, 200));
    }
    assert.ok(timedOutFrame.timedOutSeats?.includes('s0'), 's0 should be marked timed out after alarm fires');

    let s1Disconnected = false;
    ws1.ws.addEventListener('close', () => { s1Disconnected = true; });

    // Now s1 can expel s0 into a bot.
    const expelledRevoked = ws0.next((m) => m.t === 'revoked');
    const expelled = await api(stack, 'POST', `/api/v1/tables/${tableId}/expel`, { token: s1.token, seat: 's0' });
    assert.equal(expelled.status, 200);
    assert.ok(expelled.body.bots.includes('s0'));
    const expelledMsg = await expelledRevoked;
    assert.equal(expelledMsg.t, 'revoked');
    assert.equal(expelledMsg.kind, 'bot_takeover');
    assert.equal(expelledMsg.reason, 'Your seat was handed to a bot after timing out.');

    // Expelled host s0 cannot hijack s1 or reuse old seat/reclaim tokens.
    assert.equal((await api(stack, 'POST', `/api/v1/tables/${tableId}/seats/s1/reissue`, { token: s0.token })).status, 403);
    assert.equal((await api(stack, 'POST', `/api/v1/tables/${tableId}/reclaim-token`, { token: s0.token })).status, 403);
    assert.equal((await api(stack, 'POST', `/api/v1/tables/${tableId}/reclaim`, { token: preReclaim.body.reclaimToken })).status, 403);
    assert.equal((await api(stack, 'POST', `/api/v1/tables/${tableId}/reports`, { token: s0.token, category: 'other', note: 'probe' })).status, 403);
    assert.equal((await api(stack, 'POST', `/api/v1/tables/${tableId}/feedback`, { token: s0.token, rating: 1 })).status, 403);
    assert.equal((await api(stack, 'POST', `/api/v1/tables/${tableId}/rematch`, { token: s0.token })).status, 403);
    assert.equal(s1Disconnected, false, 's1 must not be disconnected by expelled host');

    // Remaining player sees s0 in bots and no longer in timedOutSeats.
    const after = await ws1.frameAtLeast(expelled.body.seq, 10_000);
    assert.ok(after.bots.includes('s0'));
    assert.ok(!after.timedOutSeats?.includes('s0'));

    ws0.close();
    ws1.close();
  });
});
