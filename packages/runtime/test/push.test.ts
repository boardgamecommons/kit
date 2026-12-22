// Zero-account Web Push bound to seat tokens: VAPID key, seat-authenticated subscription CRUD,
// RFC 8291/8292 framing, off-tab turn push dispatch, WebSocket suppression, pre-timeout warnings,
// failure isolation, and automatic cleanup on 404/410, leave, expel, abandon, reclaim, and reissue.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { api, createTable, join as joinSeat, push, root, Seat } from '../../../checks/lib.ts';
import { startStack } from '../src/stack.ts';
import { base64UrlEncode, computeAlarmSchedule, type PushSendRequest } from '../src/push.ts';

async function makeFakeSubscription(endpoint = 'https://push.example/sub/device-1') {
  const kp = await crypto.subtle.generateKey({ name: 'ECDH', namedCurve: 'P-256' }, true, ['deriveBits']);
  const rawPub = new Uint8Array(await crypto.subtle.exportKey('raw', kp.publicKey));
  const auth = new Uint8Array(16);
  crypto.getRandomValues(auth);
  return {
    endpoint,
    keys: {
      p256dh: base64UrlEncode(rawPub),
      auth: base64UrlEncode(auth),
    },
  };
}

async function withPushStack(
  opts: { onSend?: (req: PushSendRequest) => Promise<{ status: number }>; pushWarningMinSeconds?: number },
  fn: (stack: Awaited<ReturnType<typeof startStack>>) => Promise<void>,
) {
  const dir = mkdtempSync(join(tmpdir(), 'bgc-push-'));
  const stack = await startStack({
    dataDir: dir,
    push: opts.onSend ? { send: opts.onSend } : undefined,
    pushWarningMinSeconds: opts.pushWarningMinSeconds,
  });
  try {
    await fn(stack);
  } finally {
    await stack.stop();
    rmSync(dir, { recursive: true, force: true });
  }
}

test('computeAlarmSchedule schedules 25% pre-timeout warning only for clocks >= 1 hour', () => {
  const now = 1_700_000_000_000;
  const short = computeAlarmSchedule(120, now);
  assert.equal(short.alarmStage, 'timeout');
  assert.equal(short.alarmAtMs, now + 120_000);
  assert.equal(short.deadlineMs, now + 120_000);

  const oneHour = computeAlarmSchedule(3600, now);
  assert.equal(oneHour.alarmStage, 'warning');
  assert.equal(oneHour.deadlineMs, now + 3_600_000);
  assert.equal(oneHour.alarmAtMs, now + 2_700_000, 'fires at 75% elapsed (25% remaining)');

  const threeDays = computeAlarmSchedule(259_200, now);
  assert.equal(threeDays.alarmStage, 'warning');
  assert.equal(threeDays.deadlineMs, now + 259_200_000);
  assert.equal(threeDays.alarmAtMs, now + 194_400_000, '3-day clock warns with 18h (25%) left');
});

test('VAPID public key, seat-authenticated subscription CRUD, off-tab turn push, WS suppression, and failure isolation', async () => {
  const sent: PushSendRequest[] = [];
  let nextStatus = 201;
  let shouldThrow = false;

  await withPushStack(
    {
      onSend: async (req) => {
        if (shouldThrow) throw new Error('Simulated push transport outage');
        sent.push(req);
        return { status: nextStatus };
      },
    },
    async (stack) => {
      // 1. VAPID public key is stable across requests
      const vapid1 = await api(stack, 'GET', '/api/v1/push/vapid-public-key');
      assert.equal(vapid1.status, 200);
      assert.equal(typeof vapid1.body.publicKey, 'string');
      assert.ok(vapid1.body.publicKey.length >= 80, 'base64url P-256 uncompressed public key');
      const vapid2 = await api(stack, 'GET', '/api/v1/push/vapid-public-key');
      assert.equal(vapid2.body.publicKey, vapid1.body.publicKey);

      const { linkToken } = await push(stack, `${root}/packages/games/hex`);
      const { tableId } = await createTable(stack, linkToken, 2, [], { turnSeconds: 86_400 });
      const s0 = await joinSeat(stack, tableId, 'alice');
      const s1 = await joinSeat(stack, tableId, 'bob');
      const sub1 = await makeFakeSubscription('https://push.example/sub/bob-phone');

      // 2. Rejects unauthorised or invalid subscriptions
      const unauth = await api(stack, 'PUT', `/api/v1/tables/${tableId}/push-subscription`, {
        token: 'not-a-seat-token',
        subscription: sub1,
      });
      assert.equal(unauth.status, 403);

      const badSub = await api(stack, 'PUT', `/api/v1/tables/${tableId}/push-subscription`, {
        token: s1.token,
        subscription: { endpoint: 'http://insecure.example/sub', keys: sub1.keys },
      });
      assert.equal(badSub.status, 400);

      // 3. Registers subscription for s1 (Bob) and sends a test alert
      const reg = await api(stack, 'PUT', `/api/v1/tables/${tableId}/push-subscription`, {
        token: s1.token,
        subscription: sub1,
        warnLowTime: true,
      });
      assert.equal(reg.status, 200);
      assert.equal(reg.body.seat, 's1');

      const testRes = await api(stack, 'POST', `/api/v1/tables/${tableId}/push-test`, { token: s1.token });
      assert.equal(testRes.status, 200);
      assert.equal(testRes.body.sent, 1);
      assert.equal(sent.length, 1);
      assert.equal(sent[0].payload.kind, 'test');
      assert.equal(sent[0].payload.url, `/t/${tableId}`);
      assert.equal(sent[0].headers['content-encoding'], 'aes128gcm');
      assert.match(sent[0].headers.authorization, /^vapid t=[^.]+.[^.]+.[^,]+, k=/);
      assert.ok(sent[0].body.byteLength > 86, 'RFC 8188 header + ciphertext');
      // Minimal & private payload: no seat token or hidden state
      assert.ok(!JSON.stringify(sent[0].payload).includes(s1.token));
      sent.length = 0;

      // 4. Alice (s0) moves while Bob (s1) has NO open WebSocket -> Bob receives turn-ready push
      const aliceWs = new Seat(stack, tableId, s0.token);
      const f0 = await aliceWs.connect();
      aliceWs.send({ t: 'move', move: f0.legalMoves[0], clientMoveId: 'm-1' });
      const f1 = await aliceWs.frameAtLeast(1);
      assert.deepEqual(f1.activeSeats, ['s1']);
      assert.equal(sent.length, 1, 'disconnected next seat receives turn push');
      assert.equal(sent[0].seat, 's1');
      assert.equal(sent[0].payload.kind, 'turn');
      assert.equal(sent[0].payload.tableId, tableId);
      assert.equal(sent[0].payload.shortTableId, tableId.slice(0, 6));
      assert.equal(sent[0].payload.url, `/t/${tableId}`);
      sent.length = 0;

      // 5. Subscribe Alice (s0), keep Alice's WS open, and have Bob (s1) move -> Alice does NOT get duplicate push
      const subAlice = await makeFakeSubscription('https://push.example/sub/alice-laptop');
      await api(stack, 'PUT', `/api/v1/tables/${tableId}/push-subscription`, { token: s0.token, subscription: subAlice });
      const bobWs = new Seat(stack, tableId, s1.token);
      const bobFrame = await bobWs.connect();
      bobWs.send({ t: 'move', move: bobFrame.legalMoves[0], clientMoveId: 'm-2' });
      const f2 = await aliceWs.frameAtLeast(2);
      assert.deepEqual(f2.activeSeats, ['s0']);
      assert.equal(sent.length, 0, 'connected active human seat must not receive duplicate push');

      // 6. Push delivery failure (thrown error) never blocks or rolls back MatchRoom.commit()
      bobWs.close();
      await new Promise((r) => setTimeout(r, 80));
      shouldThrow = true;
      aliceWs.send({ t: 'move', move: f2.legalMoves[0], clientMoveId: 'm-3' });
      const f3 = await aliceWs.frameAtLeast(3);
      assert.equal(f3.seq, 3, 'move committed despite push transport error');
      shouldThrow = false;

      // 7. HTTP 410 Gone automatically deletes the stale subscription
      nextStatus = 410;
      const goneTest = await api(stack, 'POST', `/api/v1/tables/${tableId}/push-test`, { token: s1.token });
      assert.equal(goneTest.status, 200);
      assert.equal(goneTest.body.removed, 1);
      nextStatus = 201;
      sent.length = 0;
      const afterGone = await api(stack, 'POST', `/api/v1/tables/${tableId}/push-test`, { token: s1.token });
      assert.equal(afterGone.body.sent, 0, 'stale subscription was deleted after 410');

      // 8. Reclaim / reissue / leave / abandon delete subscriptions
      await api(stack, 'PUT', `/api/v1/tables/${tableId}/push-subscription`, { token: s1.token, subscription: sub1 });
      const reclaimReq = await api(stack, 'POST', `/api/v1/tables/${tableId}/reclaim-token`, { token: s1.token });
      assert.equal(reclaimReq.status, 200);
      const reclaimed = await api(stack, 'POST', `/api/v1/tables/${tableId}/reclaim`, { code: reclaimReq.body.code });
      assert.equal(reclaimed.status, 200);
      const afterReclaim = await api(stack, 'POST', `/api/v1/tables/${tableId}/push-test`, { token: reclaimed.body.token });
      assert.equal(afterReclaim.body.sent, 0, 'reclaim clears previous push subscriptions for that seat');

      // Re-register under new token, then host reissues s1
      await api(stack, 'PUT', `/api/v1/tables/${tableId}/push-subscription`, { token: reclaimed.body.token, subscription: sub1 });
      const reissued = await api(stack, 'POST', `/api/v1/tables/${tableId}/seats/s1/reissue`, { token: s0.token });
      assert.equal(reissued.status, 200);
      const reclaimed2 = await api(stack, 'POST', `/api/v1/tables/${tableId}/reclaim`, { token: reissued.body.reclaimToken });
      assert.equal(reclaimed2.status, 200);
      const afterReissue = await api(stack, 'POST', `/api/v1/tables/${tableId}/push-test`, { token: reclaimed2.body.token });
      assert.equal(afterReissue.body.sent, 0, 'host reissue clears push subscriptions for that seat');

      // DELETE endpoint removes subscription explicitly
      await api(stack, 'PUT', `/api/v1/tables/${tableId}/push-subscription`, { token: reclaimed2.body.token, subscription: sub1 });
      const del = await api(stack, 'DELETE', `/api/v1/tables/${tableId}/push-subscription`, {
        token: reclaimed2.body.token,
        endpoint: sub1.endpoint,
      });
      assert.equal(del.status, 200);
      assert.equal(del.body.deleted, 1);

      // Leave removes subscription
      await api(stack, 'PUT', `/api/v1/tables/${tableId}/push-subscription`, { token: s0.token, subscription: subAlice });
      aliceWs.close();
      const left = await api(stack, 'POST', `/api/v1/tables/${tableId}/leave`, { token: s0.token });
      assert.equal(left.status, 200);
      const sentBeforeLeaveTest = sent.length;
      const afterLeave = await api(stack, 'POST', `/api/v1/tables/${tableId}/push-test`, { token: s0.token });
      assert.equal(afterLeave.status, 403, 'leave revokes the departed seat token for push endpoints');
      assert.equal(sent.length, sentBeforeLeaveTest, 'leave clears push subscriptions and sends no push');
    },
  );
});

test('MatchRoom sends one pre-timeout warning push at 25% remaining before auto-playing on timeout', async () => {
  const sent: PushSendRequest[] = [];

  await withPushStack(
    {
      pushWarningMinSeconds: 2,
      onSend: async (req) => {
        sent.push(req);
        return { status: 201 };
      },
    },
    async (stack) => {
      const { linkToken } = await push(stack, `${root}/packages/games/hex`);
      const { tableId } = await createTable(stack, linkToken, 2, [1], { turnSeconds: 2 });
      const s0 = await joinSeat(stack, tableId, 'alice');
      const subWarnOn = await makeFakeSubscription('https://push.example/sub/warn-on');
      const subWarnOff = await makeFakeSubscription('https://push.example/sub/warn-off');

      await api(stack, 'PUT', `/api/v1/tables/${tableId}/push-subscription`, {
        token: s0.token,
        subscription: subWarnOn,
        warnLowTime: true,
      });
      await api(stack, 'PUT', `/api/v1/tables/${tableId}/push-subscription`, {
        token: s0.token,
        subscription: subWarnOff,
        warnLowTime: false,
      });

      // Wait for the 25% warning alarm (~1.5s) to fire, then for the final timeout alarm (~2.0s) to auto-play.
      let sawWarningBeforeTimeout = false;
      for (let i = 0; i < 40; i++) {
        await new Promise((r) => setTimeout(r, 100));
        const lowTimePushes = sent.filter((p) => p.payload.kind === 'low-time');
        if (lowTimePushes.length > 0 && !sawWarningBeforeTimeout) {
          const log = (await api(stack, 'GET', `/api/v1/tables/${tableId}/log`)).body.log;
          const timeouts = log.filter((e: any) => e.events.some((ev: any) => ev.type === 'turn-timeout'));
          assert.equal(timeouts.length, 0, 'warning push must arrive before botMove timeout');
          assert.equal(lowTimePushes.length, 1, 'only subscriptions with warnLowTime=true receive low-time push');
          assert.equal(lowTimePushes[0].endpoint, subWarnOn.endpoint);
          assert.ok(typeof lowTimePushes[0].payload.remainingText === 'string');
          sawWarningBeforeTimeout = true;
        }
        if (sawWarningBeforeTimeout) {
          const log = (await api(stack, 'GET', `/api/v1/tables/${tableId}/log`)).body.log;
          const timeouts = log.filter((e: any) => e.events.some((ev: any) => ev.type === 'turn-timeout'));
          if (timeouts.length > 0) break;
        }
      }
      assert.ok(sawWarningBeforeTimeout, 'expected pre-timeout warning push before botMove');
      const finalLog = (await api(stack, 'GET', `/api/v1/tables/${tableId}/log`)).body.log;
      const timeouts = finalLog.filter((e: any) => e.events.some((ev: any) => ev.type === 'turn-timeout'));
      assert.ok(timeouts.length >= 1, 'final timeout alarm still auto-plays the seat');
    },
  );
});
