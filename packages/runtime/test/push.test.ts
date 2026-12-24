// Zero-account Web Push bound to seat tokens: VAPID key, seat-authenticated subscription CRUD,
// RFC 8291/8292 framing, off-tab turn push dispatch, WebSocket suppression, pre-timeout warnings,
// failure isolation, and automatic cleanup on 404/410, leave, expel, abandon, reclaim, and reissue.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { api, createTable, join as joinSeat, push, root, Seat } from '../../../checks/lib.ts';
import { openCatalog } from '../src/catalog-node.ts';
import { startStack } from '../src/stack.ts';
import {
  MAX_PUSH_SUBSCRIPTIONS_PER_SEAT,
  base64UrlEncode,
  computeAlarmSchedule,
  dispatchPushForTable,
  ensureVapidKeys,
  isAllowedPushEndpoint,
  type PushSendRequest,
} from '../src/push.ts';

async function waitFor(predicate: () => boolean, timeoutMs = 2000) {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    if (predicate()) return;
    await new Promise((r) => setTimeout(r, 20));
  }
  assert.ok(predicate(), 'condition was not met before timeout');
}

async function makeFakeSubscription(endpoint = 'https://fcm.googleapis.com/fcm/send/device-1') {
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
  let throwCount = 0;

  await withPushStack(
    {
      onSend: async (req) => {
        if (shouldThrow) {
          throwCount++;
          throw new Error('Simulated push transport outage');
        }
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
      const sub1 = await makeFakeSubscription('https://fcm.googleapis.com/fcm/send/bob-phone');

      // 2. Rejects unauthorised, non-HTTPS, or non-allowlisted subscriptions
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

      const nonAllowlistedSub = await api(stack, 'PUT', `/api/v1/tables/${tableId}/push-subscription`, {
        token: s1.token,
        subscription: { endpoint: 'https://internal.attacker.test/ssrf', keys: sub1.keys },
      });
      assert.equal(nonAllowlistedSub.status, 400);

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
      await waitFor(() => sent.length === 1);
      assert.equal(sent.length, 1, 'disconnected next seat receives turn push');
      assert.equal(sent[0].seat, 's1');
      assert.equal(sent[0].payload.kind, 'turn');
      assert.equal(sent[0].payload.tableId, tableId);
      assert.equal(sent[0].payload.shortTableId, tableId.slice(0, 6));
      assert.equal(sent[0].payload.url, `/t/${tableId}`);
      sent.length = 0;

      // 5. Subscribe Alice (s0), keep Alice's WS open, and have Bob (s1) move -> Alice does NOT get duplicate push
      const subAlice = await makeFakeSubscription('https://updates.push.services.mozilla.com/wpush/v2/alice-laptop');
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
      await waitFor(() => throwCount === 1);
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

test('the player whose turn opens the match is alerted when the last friend joins, and a bot table alerts nobody', async () => {
  const sent: PushSendRequest[] = [];
  await withPushStack(
    { onSend: async (req) => { sent.push(req); return { status: 201 }; } },
    async (stack) => {
      const { linkToken } = await push(stack, `${root}/packages/games/hex`);
      const { tableId } = await createTable(stack, linkToken, 2, [], { turnSeconds: 86_400 });
      const s0 = await joinSeat(stack, tableId, 'alice');
      const subscription = await makeFakeSubscription('https://fcm.googleapis.com/fcm/send/alice-phone');
      assert.equal((await api(stack, 'PUT', `/api/v1/tables/${tableId}/push-subscription`, { token: s0.token, subscription })).status, 200);
      assert.equal(sent.length, 0, 'waiting for a friend is not a turn');
      await joinSeat(stack, tableId, 'bob');
      await waitFor(() => sent.length === 1);
      assert.equal(sent[0].seat, 's0');
      assert.equal(sent[0].payload.kind, 'turn');
      sent.length = 0;
      await createTable(stack, linkToken, 2, [1], { turnSeconds: 86_400 });
      await new Promise((r) => setTimeout(r, 200));
      assert.equal(sent.length, 0);
    },
  );
});

test('a player whose pages are all hidden is alerted, and one with a page on show is not', async () => {
  const sent: PushSendRequest[] = [];
  await withPushStack({ onSend: async (req) => (sent.push(req), { status: 201 }) }, async (stack) => {
    const { linkToken } = await push(stack, `${root}/packages/games/hex`);
    const { tableId } = await createTable(stack, linkToken, 2, [], { turnSeconds: 86_400 });
    const [s0, s1] = [await joinSeat(stack, tableId, 'alice'), await joinSeat(stack, tableId, 'bob')];
    await api(stack, 'PUT', `/api/v1/tables/${tableId}/push-subscription`, { token: s1.token, subscription: await makeFakeSubscription() });
    const alice = new Seat(stack, tableId, s0.token);
    const phone = new Seat(stack, tableId, s1.token);
    const laptop = new Seat(stack, tableId, s1.token);
    let frame = await alice.connect();
    await Promise.all([phone.connect(), laptop.connect()]);
    let n = 0;
    const move = async (from: Seat) => {
      from.send({ t: 'move', move: frame.legalMoves[0], clientMoveId: `m-${++n}` });
      const seen = await Promise.all([alice, phone].map((s) => s.frameAtLeast(n)));
      frame = seen.find((f) => f.legalMoves.length > 0)!;
      await new Promise((r) => setTimeout(r, 150)); // an alert is sent after the move
    };

    phone.send({ t: 'presence', status: 'away' });
    await move(alice);
    assert.equal(sent.length, 0, 'the laptop shows the table');
    await move(phone);
    laptop.send({ t: 'presence', status: 'away' });
    await move(alice);
    assert.deepEqual(sent.map((p) => [p.seat, p.payload.kind]), [['s1', 'turn']]);
    await move(phone);
    phone.send({ t: 'presence', status: 'here' });
    await move(alice);
    assert.equal(sent.length, 1, 'the phone shows the table again');
    for (const s of [alice, phone, laptop]) s.close();
  });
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
      const { tableId } = await createTable(stack, linkToken, 2, [1], { turnSeconds: 8 });
      const s0 = await joinSeat(stack, tableId, 'alice');
      const subWarnOn = await makeFakeSubscription('https://web.push.apple.com/sub/warn-on');
      const subWarnOff = await makeFakeSubscription('https://wns2-bl2p.notify.windows.com/w/?token=warn-off');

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

      // The warning alarm fires at 6 s and the timeout at 8 s. The log is read after the warning arrives, so the gap between them is how
      // slow a busy machine may be: at a 2 s turn it was half a second, and CI missed it.
      let sawWarningBeforeTimeout = false;
      for (let i = 0; i < 140; i++) {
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

test('isAllowedPushEndpoint enforces browser push service allowlist and blocks SSRF targets', () => {
  const allowed = [
    'https://fcm.googleapis.com/fcm/send/abc',
    'https://android.googleapis.com/gcm/send/abc',
    'https://updates.push.services.mozilla.com/wpush/v2/abc',
    'https://web.push.apple.com/QBS001',
    'https://us-east-1.push.apple.com/QBS001',
    'https://wns2-bl2p.notify.windows.com/w/?token=xyz',
  ];
  for (const endpoint of allowed) {
    assert.equal(isAllowedPushEndpoint(endpoint), true, `expected allowlisted: ${endpoint}`);
  }

  const blocked = [
    'http://fcm.googleapis.com/fcm/send/abc',
    'http://localhost:8080/push',
    'http://127.0.0.1/push',
    'https://127.0.0.1/push',
    'https://[::1]/push',
    'https://169.254.169.254/latest/meta-data/',
    'https://push.example/sub/device-1',
    'https://fcm.googleapis.com:8443/fcm/send/abc',
    'https://user:pass@fcm.googleapis.com/fcm/send/abc',
    'https://evil-notify.windows.com/w/?token=xyz',
    'https://fcm.googleapis.com.evil.test/fcm/send/abc',
    'https://push.apple.com./QBS001',
  ];
  for (const endpoint of blocked) {
    assert.equal(isAllowedPushEndpoint(endpoint), false, `expected blocked: ${endpoint}`);
  }
});

test('per-seat push subscription cap blocks excess endpoints while allowing updates and replacement after delete', async () => {
  await withPushStack({}, async (stack) => {
    const { linkToken } = await push(stack, `${root}/packages/games/hex`);
    const { tableId } = await createTable(stack, linkToken, 2, [], { turnSeconds: 86_400 });
    const s0 = await joinSeat(stack, tableId, 'alice');

    const subs = await Promise.all(
      Array.from({ length: MAX_PUSH_SUBSCRIPTIONS_PER_SEAT + 1 }, (_, i) =>
        makeFakeSubscription(`https://fcm.googleapis.com/fcm/send/device-${i}`),
      ),
    );

    for (let i = 0; i < MAX_PUSH_SUBSCRIPTIONS_PER_SEAT; i++) {
      const res = await api(stack, 'PUT', `/api/v1/tables/${tableId}/push-subscription`, {
        token: s0.token,
        subscription: subs[i],
        warnLowTime: true,
      });
      assert.equal(res.status, 200, `subscription ${i + 1} should succeed`);
    }

    // Updating an existing endpoint still succeeds at the cap
    const updateExisting = await api(stack, 'PUT', `/api/v1/tables/${tableId}/push-subscription`, {
      token: s0.token,
      subscription: subs[0],
      warnLowTime: false,
    });
    assert.equal(updateExisting.status, 200);

    // Adding one more distinct endpoint is refused with 429
    const overCap = await api(stack, 'PUT', `/api/v1/tables/${tableId}/push-subscription`, {
      token: s0.token,
      subscription: subs[MAX_PUSH_SUBSCRIPTIONS_PER_SEAT],
    });
    assert.equal(overCap.status, 429);

    // Deleting an existing endpoint frees a slot
    const del = await api(stack, 'DELETE', `/api/v1/tables/${tableId}/push-subscription`, {
      token: s0.token,
      endpoint: subs[0].endpoint,
    });
    assert.equal(del.status, 200);
    assert.equal(del.body.deleted, 1);

    const replacement = await api(stack, 'PUT', `/api/v1/tables/${tableId}/push-subscription`, {
      token: s0.token,
      subscription: subs[MAX_PUSH_SUBSCRIPTIONS_PER_SEAT],
    });
    assert.equal(replacement.status, 200);
  });
});

test('an alert being prepared when its seat changes hands is not sent', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'bgc-push-race-'));
  const catalog = openCatalog(join(dir, 'catalog.sqlite'));
  try {
    catalog.addVersion({ version_id: 'hex@1.0.0+x', game_id: 'hex', semver: '1.0.0', name: 'Hex', digest: 'x', ui: null, min_seats: 2, max_seats: 2, ai: null }, 'link');
    catalog.addTable({ table_id: 't1', version_id: 'hex@1.0.0+x', link_token: 'link', seats: 2, bots: '[]', turn_seconds: null });
    const { endpoint, keys } = await makeFakeSubscription();
    const send = async () => { sent++; return { status: 201 }; };
    let sent = 0;
    catalog.upsertPushSubscription({ table_id: 't1', seat: 's0', endpoint, ...keys });
    const underway = dispatchPushForTable(catalog, { tableId: 't1', seats: ['s0'], kind: 'turn', runtime: { send } });
    catalog.dropSeat('t1', 's0');
    assert.deepEqual(await underway, { sent: 0, removed: 1, failed: 0 });
    assert.equal(sent, 0);
    catalog.upsertPushSubscription({ table_id: 't1', seat: 's0', endpoint, ...keys });
    assert.equal((await dispatchPushForTable(catalog, { tableId: 't1', seats: ['s0'], kind: 'turn', runtime: { send } })).sent, 1);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test('slow push service does not block the room queue or delay subsequent moves', async () => {
  const sent: PushSendRequest[] = [];
  let releasePush!: () => void;
  let pushStarted = false;
  const pushGate = new Promise<void>((resolve) => {
    releasePush = resolve;
  });

  await withPushStack(
    {
      onSend: async (req) => {
        pushStarted = true;
        await pushGate;
        sent.push(req);
        return { status: 201 };
      },
    },
    async (stack) => {
      const { linkToken } = await push(stack, `${root}/packages/games/hex`);
      const { tableId } = await createTable(stack, linkToken, 2, [], { turnSeconds: 86_400 });
      const s0 = await joinSeat(stack, tableId, 'alice');
      const s1 = await joinSeat(stack, tableId, 'bob');
      const subBob = await makeFakeSubscription('https://fcm.googleapis.com/fcm/send/bob-slow');
      await api(stack, 'PUT', `/api/v1/tables/${tableId}/push-subscription`, {
        token: s1.token,
        subscription: subBob,
      });

      const aliceWs = new Seat(stack, tableId, s0.token);
      const f0 = await aliceWs.connect();
      aliceWs.send({ t: 'move', move: f0.legalMoves[0], clientMoveId: 'slow-1' });

      // Move 1 commits and broadcasts even though the push service is still blocked on pushGate.
      const f1 = await aliceWs.frameAtLeast(1);
      assert.deepEqual(f1.activeSeats, ['s1']);
      await waitFor(() => pushStarted);
      assert.equal(sent.length, 0, 'push is still in flight');

      // Bob connects and plays move 2 while the first push is STILL blocked on pushGate.
      const bobWs = new Seat(stack, tableId, s1.token);
      const bobFrame = await bobWs.connect();
      bobWs.send({ t: 'move', move: bobFrame.legalMoves[0], clientMoveId: 'slow-2' });
      const f2 = await aliceWs.frameAtLeast(2);
      assert.equal(f2.seq, 2, 'subsequent move completed without waiting for slow push');
      assert.equal(sent.length, 0, 'slow push was still blocked while move 2 completed');

      // Now let the slow push complete and verify it delivered.
      releasePush();
      await waitFor(() => sent.length === 1);
      assert.equal(sent[0].seat, 's1');
      aliceWs.close();
      bobWs.close();
    },
  );
});

test('concurrent VAPID key initialization converges on a single signing key', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'bgc-vapid-race-'));
  const dbPath = join(dir, 'catalog.sqlite');
  const catA = openCatalog(dbPath);
  const catB = openCatalog(dbPath);
  try {
    // Simulate concurrent initialization both within one catalog and across two separate catalog handles on the same DB.
    const [k1, k2, k3, k4] = await Promise.all([
      ensureVapidKeys(catA),
      ensureVapidKeys(catA),
      ensureVapidKeys(catB),
      ensureVapidKeys(catB),
    ]);
    assert.equal(k2.publicKey, k1.publicKey);
    assert.equal(k3.publicKey, k1.publicKey);
    assert.equal(k4.publicKey, k1.publicKey);
    assert.equal(catA.setting('vapid_public_key'), k1.publicKey);
    assert.equal(catB.setting('vapid_public_key'), k1.publicKey);
    assert.equal(catA.setting('vapid_private_jwk'), catB.setting('vapid_private_jwk'));
  } finally {
    catA.close();
    catB.close();
    rmSync(dir, { recursive: true, force: true });
  }
});
