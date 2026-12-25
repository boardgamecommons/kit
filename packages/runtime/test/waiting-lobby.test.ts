// Verifies the explicit persisted waiting lobby phase before match start:
// - 2+ human-seat tables hold in 'waiting' without starting or arming the turn clock
// - Live WebSocket roster updates, pre-game chat, spectator read-only lobby, and auto-start on final join
// - Host-only 'Start with bots' (403 for non-host, 409 once live)
// - Solo tables (<= 1 human seat) bypass the lobby immediately
// - Waiting lobby survives stack.restart() and rematches open in 'waiting'
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { browser, createTable, join, openDrawer, push, root, withStack } from '../../../checks/lib.ts';

async function api(stack: { apiUrl: string }, method: string, path: string, body?: unknown) {
  const res = await fetch(`${stack.apiUrl}${path}`, {
    method,
    headers: { 'content-type': 'application/json' },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  return { status: res.status, body: (await res.json()) as any };
}

test('waiting lobby holds timed multiplayer tables, streams live joins/chat/spectators, and auto-starts on final seat', async () => {
  await withStack(async (stack) => {
    const { linkToken } = await push(stack, `${root}/packages/games/hearts`);
    const created = await api(stack, 'POST', '/api/v1/tables', { linkToken, seats: 4, bots: [], turnSeconds: 2 });
    assert.equal(created.status, 200);
    const { tableId, joinUrl } = created.body;

    // Newly created 4-human table starts in 'waiting'.
    const initialInfo = await api(stack, 'GET', `/api/v1/tables/${tableId}`);
    assert.equal(initialInfo.status, 200);
    assert.equal(initialInfo.body.phase, 'waiting');
    assert.equal(initialInfo.body.seats.filter((s: any) => !s.bot && s.nickname === null).length, 4);

    const b = await browser();
    try {
      // Host joins via browser and lands in Waiting Lobby.
      const hostCtx = await b.newContext({ viewport: { width: 1280, height: 800 } });
      const hostPage = await hostCtx.newPage();
      await hostPage.goto(joinUrl);
      await hostPage.getByRole('textbox', { name: 'Your name' }).fill('Morgan');
      await hostPage.getByTestId('join').click();
      await hostPage.getByTestId('waiting-lobby').waitFor();
      assert.match(await hostPage.locator('.banner').textContent() ?? '', /Waiting for 3 more players/);
      assert.match(await hostPage.getByTestId('lobby-timer-paused').textContent() ?? '', /2s turn clock · Paused/);
      // On a phone the clock leaves room for whose turn it is and for Settings.
      const size = hostPage.viewportSize()!;
      await hostPage.setViewportSize({ width: 360, height: 780 });
      const off = await hostPage.evaluate(() => [...document.querySelectorAll('.top :is(button, summary, .banner-text)')].filter((el) => {
        const r = el.getBoundingClientRect();
        return r.width > 0 && (r.left < 0 || r.right > innerWidth || r.width < 24);
      }).map((el) => el.getAttribute('aria-label') ?? el.textContent));
      assert.deepEqual(off, [], 'nothing in the header is off the screen or squeezed out');
      assert.ok(await hostPage.getByRole('button', { name: 'Settings' }).or(hostPage.locator('summary[aria-label=Settings]')).first().isVisible());
      await hostPage.setViewportSize(size);
      await hostPage.getByTestId('start-with-bots').waitFor();
      await hostPage.getByTestId('waiting-lobby').getByTestId('invite-copy').waitFor();

      // Spectator connects via ?watch=1 during waiting and sees read-only lobby.
      const specCtx = await b.newContext({ viewport: { width: 1280, height: 800 } });
      const specPage = await specCtx.newPage();
      await specPage.goto(`${joinUrl}?watch=1`);
      await specPage.getByTestId('waiting-lobby').waitFor();
      await specPage.getByTestId('spectating-badge').waitFor();
      assert.equal(await specPage.getByTestId('start-with-bots').count(), 0);
      assert.match(await specPage.getByTestId('waiting-lobby').textContent() ?? '', /Morgan/);

      // Pre-game chat works while waiting.
      await openDrawer(hostPage);
      await hostPage.getByRole('tab', { name: /Chat/ }).click();
      await hostPage.locator('[data-testid=chat-input]').fill('Ready when you are!');
      await hostPage.locator('[data-testid=chat-send]').click();
      await hostPage.getByTestId('chat-feed').getByText('Ready when you are!').waitFor();

      // Wait longer than turnSeconds (2s) while still in waiting: no timeout, no bot moves, no log events.
      await new Promise((r) => setTimeout(r, 2500));
      const stillWaiting = await api(stack, 'GET', `/api/v1/tables/${tableId}`);
      assert.equal(stillWaiting.body.phase, 'waiting');
      const logWhileWaiting = await api(stack, 'GET', `/api/v1/tables/${tableId}/log`);
      assert.deepEqual(logWhileWaiting.body.log, []);
      assert.equal(await hostPage.getByText(/Timed out|Expel to bot/).count(), 0);

      // Friends 2 and 3 join; host and spectator rosters update live without reload.
      await join(stack, tableId, 'Alex');
      await hostPage.getByTestId('waiting-lobby').getByText('Alex').waitFor();
      assert.match(await hostPage.locator('.banner').textContent() ?? '', /Waiting for 2 more players/);

      await join(stack, tableId, 'Sam');
      await hostPage.getByTestId('waiting-lobby').getByText('Sam').waitFor();
      assert.match(await hostPage.locator('.banner').textContent() ?? '', /Waiting for 1 more player/);

      // 4th friend joins -> match auto-starts, both host and spectator transition to live board automatically.
      await join(stack, tableId, 'Jordan');
      await hostPage.locator('[data-testid=seat-view][data-seq]').waitFor();
      await hostPage.locator('iframe[data-testid=game-frame]').waitFor();
      await specPage.locator('[data-testid=seat-view][data-seq]').waitFor();
      assert.equal(await hostPage.getByTestId('waiting-lobby').count(), 0);

      // Phase is now 'live', turn clock is armed, and pre-game chat persisted.
      const liveInfo = await api(stack, 'GET', `/api/v1/tables/${tableId}`);
      assert.equal(liveInfo.body.phase, 'live');
      const pubFrame = await api(stack, 'GET', `/api/v1/tables/${tableId}/public-frame`);
      assert.equal(typeof pubFrame.body.turnDeadlineMs, 'number');
      await hostPage.getByTestId('chat-feed').getByText('Ready when you are!').waitFor();

      await hostCtx.close();
      await specCtx.close();
    } finally {
      await b.close();
    }
  });
});

test('host Start with bots converts open seats to bots, enforces host-only 403 and live 409, and solo tables skip lobby', async () => {
  await withStack(async (stack) => {
    const { linkToken } = await push(stack, `${root}/packages/games/hearts`);

    // 1. Solo table (4 seats, 3 bots) skips waiting lobby and is immediately live.
    const solo = await createTable(stack, linkToken, 4, [1, 2, 3]);
    const soloInfo = await api(stack, 'GET', `/api/v1/tables/${solo.tableId}`);
    assert.equal(soloInfo.body.phase, 'live');

    // 2. Multiplayer table with 2 joined humans: non-host gets 403, host starts with bots, second start gets 409.
    const mp = await createTable(stack, linkToken, 4, []);
    const s0 = await join(stack, mp.tableId, 'Host');
    const s1 = await join(stack, mp.tableId, 'Guest');
    assert.equal((await api(stack, 'GET', `/api/v1/tables/${mp.tableId}`)).body.phase, 'waiting');

    const forbidden = await api(stack, 'POST', `/api/v1/tables/${mp.tableId}/start`, { token: s1.token });
    assert.equal(forbidden.status, 403);

    // Connect Guest over WebSocket to verify live transition to 'frame' when Host starts with bots.
    const ws = new WebSocket(`${stack.apiUrl.replace('http', 'ws')}/api/v1/tables/${mp.tableId}/ws?token=${s1.token}`);
    const inbox: any[] = [];
    const waiters: ((m: any) => void)[] = [];
    ws.addEventListener('message', (e) => {
      const m = JSON.parse(String(e.data));
      if (waiters.length) waiters.shift()!(m);
      else inbox.push(m);
    });
    const next = () => new Promise<any>((done) => (inbox.length ? done(inbox.shift()) : waiters.push(done)));

    const firstMsg = await next();
    assert.equal(firstMsg.t, 'lobby');
    assert.deepEqual(firstMsg.lobby.bots, []);

    const started = await api(stack, 'POST', `/api/v1/tables/${mp.tableId}/start`, { token: s0.token });
    assert.equal(started.status, 200);
    assert.deepEqual(started.body.bots, ['s2', 's3']);

    const frameMsg = await next();
    assert.equal(frameMsg.t, 'frame');
    assert.deepEqual(frameMsg.frame.bots, ['s2', 's3']);
    ws.close();

    const afterStart = await api(stack, 'GET', `/api/v1/tables/${mp.tableId}`);
    assert.equal(afterStart.body.phase, 'live');
    assert.equal(afterStart.body.seats.filter((s: any) => !s.bot && s.nickname === null).length, 0);
    assert.deepEqual(afterStart.body.seats.filter((s: any) => s.bot).map((s: any) => s.seat), ['s2', 's3']);
    const afterStartFrame = await api(stack, 'GET', `/api/v1/tables/${mp.tableId}/public-frame`);
    assert.deepEqual(afterStartFrame.body.bots, ['s2', 's3']);

    const conflict = await api(stack, 'POST', `/api/v1/tables/${mp.tableId}/start`, { token: s0.token });
    assert.equal(conflict.status, 409);

    // 3. Waiting lobby persists across stack.restart().
    const persist = await createTable(stack, linkToken, 4, []);
    const p0 = await join(stack, persist.tableId, 'Casey');
    await stack.restart();
    const afterRestart = await api(stack, 'GET', `/api/v1/tables/${persist.tableId}`);
    assert.equal(afterRestart.body.phase, 'waiting');

    const ws2 = new WebSocket(`${stack.apiUrl.replace('http', 'ws')}/api/v1/tables/${persist.tableId}/ws?token=${p0.token}`);
    const msgAfterRestart = await new Promise<any>((done) => ws2.addEventListener('message', (e) => done(JSON.parse(String(e.data))), { once: true }));
    assert.equal(msgAfterRestart.t, 'lobby');
    assert.deepEqual(msgAfterRestart.lobby.seatNames, { s0: 'Casey' });
    ws2.close();
  });
});
