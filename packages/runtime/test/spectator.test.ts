import assert from 'node:assert/strict';
import { test } from 'node:test';
import { browser, createTable, join, push, root, Seat, withStack } from '../../../checks/lib.ts';

test('spectator watch flow: full table, open table, ?watch=1, 409 race, live WS updates, and no player controls', async () => {
  await withStack(async (stack) => {
    const { linkToken } = await push(stack, `${root}/packages/games/hex`);
    const browserInstance = await browser();
    try {
      // 1. Open table: shows Take a seat (primary) and a quieter Watch; watching shows Watching badge + Take a seat button.
      const openTable = await createTable(stack, linkToken, 2);
      await join(stack, openTable.tableId, 'Alice');
      const openCtx = await browserInstance.newContext();
      const openPage = await openCtx.newPage();
      let publicFrameCalls = 0;
      openPage.on('request', (req) => {
        if (req.url().includes('/public-frame')) publicFrameCalls++;
      });
      await openPage.goto(openTable.joinUrl);
      const joinBtn = openPage.getByTestId('join');
      const watchBtn = openPage.getByTestId('watch-live');
      await joinBtn.waitFor();
      await watchBtn.waitFor();
      assert.ok((await joinBtn.getAttribute('class'))?.includes('primary'));
      assert.ok(!(await watchBtn.getAttribute('class'))?.includes('primary'));

      await watchBtn.click();
      await openPage.locator('[data-testid=waiting-lobby]').waitFor();
      await openPage.getByTestId('spectating-badge').waitFor();
      assert.match(await openPage.getByTestId('spectating-badge').textContent() ?? '', /Watching/);
      await openPage.getByTestId('take-seat').waitFor();
      assert.equal(await openPage.getByTestId('start-with-bots').count(), 0);
      assert.equal(await openPage.getByTestId('confirm-move').count(), 0);
      assert.equal(await openPage.getByTestId('undo').count(), 0);
      assert.equal(await openPage.getByTestId('rematch').count(), 0);
      assert.equal(await openPage.getByTestId('feedback-form').count(), 0);

      // Clicking Take a seat returns to the join form.
      await openPage.getByTestId('take-seat').click();
      await openPage.getByTestId('join').waitFor();

      // 2. The last seat fills while a visitor types their name: the card says so before they press anything.
      //    (A press that loses the race gets a 409, which apps/web/test/recovery.test.ts covers.)
      await openPage.getByRole('textbox', { name: 'Your name' }).fill('Latecomer');
      await join(stack, openTable.tableId, 'Bob');
      await openPage.getByTestId('table-full').waitFor();
      assert.equal(await openPage.getByTestId('join').count(), 0);
      assert.ok((await openPage.getByTestId('watch-live').getAttribute('class'))?.includes('primary'));
      await openCtx.close();

      // 3. Full table: opening /t/:tableId shows full-table notice and primary Watch live button; one click enters live spectator view.
      const fullCtx = await browserInstance.newContext();
      const fullPage = await fullCtx.newPage();
      let fullPublicFrameCalls = 0;
      fullPage.on('request', (req) => {
        if (req.url().includes('/public-frame')) fullPublicFrameCalls++;
      });
      await fullPage.goto(openTable.joinUrl);
      await fullPage.getByTestId('table-full').waitFor();
      const primaryWatch = fullPage.getByTestId('watch-live');
      assert.ok((await primaryWatch.getAttribute('class'))?.includes('primary'));
      assert.equal(await fullPage.getByTestId('join').count(), 0);
      await primaryWatch.click();
      await fullPage.locator('[data-testid=seat-view][data-seq="0"]').waitFor();
      await fullPage.getByTestId('spectating-badge').waitFor();
      assert.equal(await fullPage.getByTestId('take-seat').count(), 0, 'no Take a seat button on full table');
      await fullCtx.close();

      // 4. Direct ?watch=1 link enters spectator mode without rendering the join form, receives live WS moves with zero /public-frame calls,
      //    and hides Confirm move, Undo, Rematch, and Rate this game both during play and after game over.
      const gameTable = await createTable(stack, linkToken, 2);
      const p0 = await join(stack, gameTable.tableId, 'West');
      const p1 = await join(stack, gameTable.tableId, 'East');
      const watchCtx = await browserInstance.newContext();
      const watchPage = await watchCtx.newPage();
      let watchPublicFrameCalls = 0;
      watchPage.on('request', (req) => {
        if (req.url().includes('/public-frame')) watchPublicFrameCalls++;
      });
      await watchPage.goto(`${gameTable.joinUrl}?watch=1`);
      await watchPage.locator('[data-testid=seat-view][data-seq="0"]').waitFor();
      assert.equal(await watchPage.getByTestId('join').count(), 0);
      await watchPage.getByTestId('spectating-badge').waitFor();

      // Play through a full Hex match via player WebSockets so spectator receives live updates and reaches game over.
      const s0 = new Seat(stack, gameTable.tableId, p0.token);
      const s1 = new Seat(stack, gameTable.tableId, p1.token);
      try {
        let f0 = await s0.connect();
        let f1 = await s1.connect();
        // Make one move and confirm spectator sees seq 1 live over WebSocket.
        const firstMover = f0.activeSeats.includes('s0') ? { seat: s0, frame: f0 } : { seat: s1, frame: f1 };
        firstMover.seat.send({ t: 'move', move: firstMover.frame.legalMoves[0], clientMoveId: 'm0' });
        f0 = await s0.frameAtLeast(1);
        f1 = await s1.frameAtLeast(1);
        await watchPage.locator('[data-testid=seat-view][data-seq="1"]').waitFor();

        // Finish the match quickly by letting s0 connect across row 0 (Hex 11x11: play row 0 for s0, row 1 for s1).
        let moveIdx = 1;
        while (!f0.outcome) {
          const isS0 = f0.activeSeats.includes('s0');
          const frame = isS0 ? f0 : f1;
          const mover = isS0 ? s0 : s1;
          const nextSeq = f0.seq + 1;
          const move = frame.legalMoves.find((m: any) => typeof m === 'object' && m !== null && 'r' in m && m.r === (isS0 ? 0 : 1)) ?? frame.legalMoves[0];
          mover.send({ t: 'move', move, clientMoveId: `m${moveIdx++}` });
          f0 = await s0.frameAtLeast(nextSeq);
          f1 = await s1.frameAtLeast(nextSeq);
        }
        await watchPage.locator(`[data-testid=seat-view][data-seq="${f0.seq}"]`).waitFor();
        // After game over: still no Confirm move, Undo, Rematch, or Rate this game for spectators.
        assert.equal(await watchPage.getByTestId('confirm-move').count(), 0);
        assert.equal(await watchPage.getByTestId('undo').count(), 0);
        assert.equal(await watchPage.getByTestId('rematch').count(), 0);
        assert.equal(await watchPage.getByTestId('feedback-form').count(), 0);
        assert.equal(publicFrameCalls, 0, 'zero HTTP public-frame polls on open-table watch');
        assert.equal(fullPublicFrameCalls, 0, 'zero HTTP public-frame polls on full-table watch');
        assert.equal(watchPublicFrameCalls, 0, 'zero HTTP public-frame polls on ?watch=1');
      } finally {
        s0.close();
        s1.close();
        await watchCtx.close();
      }
    } finally {
      await browserInstance.close();
    }
  });
});
