// T-3: turn confirm, and undo until hidden information is revealed.
// Acceptance: undo is rejected after a card draw, accepted before.
// Terraces turns are "place a tile" (no reveal) then "draw a tile" (reveals the drawn tile to its owner).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { Seat, browser, core, createTable, join, loadGame, push, root, withStack } from './lib.ts';

test('kernel: undo restores the exact state before a draw, and is refused after one', async () => {
  const game = await loadGame('terraces');
  const { hostOf, startMatch, act, frameFor, stateHash } = await core();
  const host = hostOf(game);
  let rec = await startMatch(host, { version: 'terraces@0.0.0+t', seats: ['s0', 's1'], bots: [], seed: '3'.repeat(64) });
  const seat = game.activeSeats(rec.state as any)[0];
  const other = seat === 's0' ? 's1' : 's0';
  const before = stateHash(rec.state);
  const place = (game.getLegalMoves(rec.state as any, seat) as any[]).find((m) => m.kind === 'place');
  assert.ok(place, 'a place move exists');
  let r = await act(host, rec, seat, { kind: 'move', move: place });
  assert.ok(r.ok);
  rec = (r as any).rec;
  assert.equal((await frameFor(host, rec, seat)).canUndo, true);
  assert.equal((await act(host, rec, other, { kind: 'undo' })).ok, false, 'only the mover may undo');
  r = await act(host, rec, seat, { kind: 'undo' });
  assert.ok(r.ok, 'undo before the draw is accepted');
  rec = (r as any).rec;
  assert.equal(stateHash(rec.state), before);

  rec = ((await act(host, rec, seat, { kind: 'move', move: place })) as any).rec;
  const draw = (game.getLegalMoves(rec.state as any, seat) as any[]).find((m) => m.kind === 'draw');
  assert.ok(draw, 'draw follows place');
  r = await act(host, rec, seat, { kind: 'move', move: draw });
  assert.ok(r.ok);
  rec = (r as any).rec;
  assert.equal(rec.revealBarrierSeq, rec.seq);
  assert.equal((await frameFor(host, rec, seat)).canUndo, false);
  const refused = await act(host, rec, seat, { kind: 'undo' });
  assert.equal(refused.ok, false, 'undo after the draw is rejected');
  assert.ok(!refused.ok && refused.error.length > 5, 'with a reason');
});

test('room: the same undo rule holds over the wire', async () => {
  await withStack(async (stack) => {
    const { linkToken } = await push(stack, `${root}/packages/games/terraces`);
    const { tableId } = await createTable(stack, linkToken, 2);
    const a = new Seat(stack, tableId, (await join(stack, tableId, 'a')).token);
    const b = new Seat(stack, tableId, (await join(stack, tableId, 'b')).token);
    const fa = await a.connect();
    const fb = await b.connect();
    const mover = fa.activeSeats.includes(fa.seat!) ? a : b;
    let f = mover === a ? fa : fb;
    const place = (f.legalMoves as any[]).find((m) => m.kind === 'place');
    mover.send({ t: 'move', move: place, clientMoveId: 'p1' });
    f = ((await mover.next((m) => m.t === 'frame' && m.frame.seq > f.seq)) as any).frame;
    assert.equal(f.canUndo, true);
    mover.send({ t: 'undo' });
    const undone = ((await mover.next((m) => m.t === 'frame' && m.frame.seq < f.seq)) as any).frame;
    assert.equal(undone.seq, f.seq - 1);
    mover.send({ t: 'move', move: place, clientMoveId: 'p2' });
    f = ((await mover.next((m) => m.t === 'frame' && m.frame.seq > undone.seq)) as any).frame;
    mover.send({ t: 'move', move: (f.legalMoves as any[]).find((m) => m.kind === 'draw'), clientMoveId: 'd1' });
    f = ((await mover.next((m) => m.t === 'frame' && m.frame.seq > f.seq)) as any).frame;
    assert.equal(f.canUndo, false);
    mover.send({ t: 'undo' });
    const err = await mover.next((m) => m.t === 'error');
    assert.ok((err as any).error.length > 5);
    a.close();
    b.close();
  });
});

test('table: a player confirms a placement, undoes it with the Undo button, and cannot undo after drawing', async () => {
  await withStack(async (stack) => {
    const { linkToken } = await push(stack, `${root}/packages/games/terraces`);
    const { tableId, joinUrl } = await createTable(stack, linkToken, 2);
    const b = await browser();
    try {
      const page = await b.newPage();
      await page.goto(joinUrl);
      await page.locator('input[name=nickname]').fill('undoer');
      await page.locator('[data-testid=join]').click();
      await page.locator('[data-testid=seated]').waitFor();
      await join(stack, tableId, 'other');
      const view = page.locator('[data-testid=seat-view][data-your-turn=true]');
      await view.waitFor();
      const seq = async () => Number(await page.locator('[data-testid=seat-view]').getAttribute('data-seq'));
      const start = await seq();
      const game = page.frameLocator('iframe[data-testid=game-frame]');
      const undo = page.locator('[data-testid=undo]');
      // Turn confirm: choosing a square does nothing until the player confirms.
      await game.locator('[data-move-index]').first().click();
      assert.equal(await seq(), start, 'nothing is sent before confirm');
      await page.locator('[data-testid=confirm-move]').click();
      await page.waitForFunction((s) => Number(document.querySelector('[data-testid=seat-view]')?.getAttribute('data-seq')) === s + 1, start);
      assert.equal(await undo.isEnabled(), true, 'undo is offered before the draw');
      await undo.click();
      await page.waitForFunction((s) => Number(document.querySelector('[data-testid=seat-view]')?.getAttribute('data-seq')) === s, start);
      // Place again, then draw: the draw reveals a tile, so undo is no longer offered.
      await game.locator('[data-move-index]').first().click();
      await page.locator('[data-testid=confirm-move]').click();
      await page.waitForFunction((s) => Number(document.querySelector('[data-testid=seat-view]')?.getAttribute('data-seq')) === s + 1, start);
      await game.locator('[data-move-index]').first().click();
      await page.locator('[data-testid=confirm-move]').click();
      await page.waitForFunction((s) => Number(document.querySelector('[data-testid=seat-view]')?.getAttribute('data-seq')) === s + 2, start);
      assert.equal(await undo.isEnabled(), false, 'undo is refused after the draw');
    } finally {
      await b.close();
    }
  });
});
