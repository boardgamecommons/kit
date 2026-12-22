// T-4: every illegal action explained in plain text; legal moves highlighted.
// Acceptance: 100% of illegal actions return a message.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { GAMES, Seat, browser, core, createTable, join, loadGame, push, root, withStack } from './lib.ts';

const plain = (msg: unknown) =>
  typeof msg === 'string' && msg.trim().length >= 8 && !/[<>]|undefined|TypeError|ReferenceError|\n\s+at /.test(msg);

function mutate(move: any): any[] {
  if (move === null || typeof move !== 'object') return [move === 0 ? 999 : `${move}x`];
  return Object.keys(move).flatMap((k) => {
    const v = move[k];
    if (typeof v === 'number') return [{ ...move, [k]: v + 1000 }, { ...move, [k]: -1 }];
    if (typeof v === 'string') return [{ ...move, [k]: `${v}?` }];
    if (Array.isArray(v)) return [{ ...move, [k]: [] }];
    return [];
  });
}

for (const name of GAMES) {
  test(`${name}: every illegal action is refused with a plain-text reason`, async () => {
    const game = await loadGame(name);
    const { hostOf, startMatch, act, createRng } = await core();
    const host = hostOf(game);
    const seats = Array.from({ length: game.maxSeats }, (_, i) => `s${i}`);
    let rec = await startMatch(host, { version: `${name}@0.0.0+t`, seats, bots: [], seed: '4'.repeat(64) });
    const rng = createRng(`t4-${name}`);
    let tried = 0;
    let explained = 0;
    for (let step = 0; step < 40 && !game.outcome(rec.state as any); step++) {
      const active = game.activeSeats(rec.state as any);
      const seat = active[0];
      const legal = game.getLegalMoves(rec.state as any, seat);
      const legalJson = new Set(legal.map((m) => JSON.stringify(m)));
      const idle = seats.find((s) => !active.includes(s));
      const attempts: [string, any][] = [
        [seat, null],
        [seat, {}],
        [seat, 'nonsense'],
        [seat, 42],
        [seat, { kind: 'no-such-move' }],
        ['not-a-seat', legal[0]],
        ...(idle ? ([[idle, legal[0]]] as [string, any][]) : []),
        ...legal.slice(0, 3).flatMap((m) => mutate(m).filter((x) => !legalJson.has(JSON.stringify(x))).map((x) => [seat, x] as [string, any])),
      ];
      for (const [s, move] of attempts) {
        tried++;
        const res = await act(host, rec, s, { kind: 'move', move });
        assert.equal(res.ok, false, `${name} accepted illegal ${JSON.stringify(move)} from ${s}`);
        if (!res.ok && plain(res.error)) explained++;
        else console.log(`unexplained: ${JSON.stringify(move)} -> ${JSON.stringify(res)}`);
      }
      const ok = await act(host, rec, seat, { kind: 'move', move: legal[rng.int(legal.length)] });
      assert.ok(ok.ok);
      if (ok.ok) rec = ok.rec;
    }
    console.log(`${name}: ${explained}/${tried} illegal actions explained`);
    assert.ok(tried > 100);
    assert.equal(explained, tried);
  });
}

test('Hearts: playing a card you do not hold is refused with a reason', async () => {
  const game = await loadGame('hearts');
  const { hostOf, startMatch, act, frameFor } = await core();
  const host = hostOf(game);
  const rec = await startMatch(host, { version: 'hearts@0.0.0+t', seats: ['s0', 's1', 's2', 's3'], bots: [], seed: '5'.repeat(64) });
  const seat = game.activeSeats(rec.state as any)[0];
  const hand: string[] = ((await frameFor(host, rec, seat)).view as any).hand;
  const notMine = ['2C', '3D', 'QS', 'AH', 'KH', '10S'].find((c) => !hand.includes(c))!;
  for (const move of (game.getLegalMoves(rec.state as any, seat) as any[]).slice(0, 1)) {
    const forged = JSON.parse(JSON.stringify(move).replace(/"(10|[2-9JQKA])[CDHS]"/, `"${notMine}"`));
    const res = await act(host, rec, seat, { kind: 'move', move: forged });
    assert.equal(res.ok, false);
    assert.ok(!res.ok && plain(res.error), !res.ok ? res.error : '');
  }
});

test('the table highlights exactly the legal moves and explains a tap on an illegal one', async () => {
  await withStack(async (stack) => {
    const { linkToken } = await push(stack, `${root}/packages/games/hex`);
    const { tableId, joinUrl } = await createTable(stack, linkToken, 2);
    const b = await browser();
    try {
      const page = await b.newPage();
      await page.goto(joinUrl);
      await page.locator('input[name=nickname]').fill('t4');
      await page.locator('[data-testid=join]').click();
      await page.locator('[data-testid=seated]').waitFor();
      const opp = new Seat(stack, tableId, (await join(stack, tableId, 'opp')).token);
      let f = await opp.connect();
      // Tester (first seat) moves; then compare highlights with the opponent-side legal list after the reply.
      const game = page.frameLocator('iframe[data-testid=game-frame]');
      await game.locator('[data-move-index]').first().click();
      // Listen first: the frame can arrive before the click returns.
      const after = (seq: number) => opp.next((m) => m.t === 'frame' && m.frame.seq > seq) as Promise<any>;
      const moved = after(f.seq);
      await page.locator('[data-testid=confirm-move]').click();
      f = (await moved).frame;
      const replied = after(f.seq);
      opp.send({ t: 'move', move: f.legalMoves[0], clientMoveId: 'o1' });
      f = (await replied).frame;
      await page.waitForFunction((s) => Number(document.querySelector('[data-testid=seat-view]')?.getAttribute('data-seq')) >= s, f.seq);
      const testerLegal = (await new Seat(stack, tableId, await page.evaluate(() => (window as any).__bgcToken)).connect()).legalMoves.length;
      assert.equal(await game.locator('[data-move-index]').count(), testerLegal);
      await game.locator('[data-cell]:not([data-move-index])').first().click();
      const msg = page.locator('[data-testid=message]');
      await msg.waitFor();
      assert.ok(plain(await msg.textContent()), 'an illegal tap is explained');
      opp.close();
    } finally {
      await b.close();
    }
  });
});
