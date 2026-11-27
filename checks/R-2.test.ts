// R-2: creator rules run in a sandbox with no network, a CPU cap per move and a memory cap.
// Acceptance: an injected infinite loop and a memory bomb are killed without touching other rooms.
// checks/fixtures/hostile is a pushed creator game whose moves attack the sandbox.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { ARMED } from './fixtures/hostile/src/index.ts';
import { Seat, createTable, join, push, root, withStack } from './lib.ts';

async function seated(stack: any, linkToken: string) {
  const { tableId } = await createTable(stack, linkToken, 2);
  const a = new Seat(stack, tableId, (await join(stack, tableId, 'a')).token);
  const b = new Seat(stack, tableId, (await join(stack, tableId, 'b')).token);
  const fa = await a.connect();
  await b.connect();
  return { a, b, frame: fa };
}

/** Plays the hostile fixture's clean moves until its attacks are legal (it sleeps through admission, R-7). */
async function arm(seat: Seat) {
  for (let i = 0; i < ARMED; i++) assert.equal((await move(seat, 'ok', `arm-${i}`)).m.t, 'frame');
}

async function move(seat: Seat, kind: string, id: string) {
  const before = seat.latestFrame()!.seq;
  const started = Date.now();
  seat.send({ t: 'move', move: { kind }, clientMoveId: id });
  const m = await seat.next((x) => (x.t === 'frame' && x.frame.seq > before) || (x.t === 'error' && x.clientMoveId === id), 10_000);
  return { m, ms: Date.now() - started };
}

// 'memory' is one long Array.fill, stopped by the time watchdog; 'strmem' doubles a string and must hit the 32 MiB cap.
const EXPECT: Record<string, RegExp> = { loop: /time limit/i, memory: /time limit|memory/i, strmem: /memory/i, stack: /stack/i };

for (const attack of Object.keys(EXPECT)) {
  test(`a ${attack} attack is killed and refused while a neighbouring room keeps playing`, async () => {
    await withStack(async (stack) => {
      const { linkToken } = await push(stack, `${root}/checks/fixtures/hostile`);
      const victim = await seated(stack, linkToken);
      const neighbour = await seated(stack, linkToken);
      await arm(victim.a);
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
      assert.match((killed.m as any).error, EXPECT[attack]);
      assert.ok(killed.ms < 500, `killed in ${killed.ms} ms`);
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

test('creator UI code in the game frame has no network, no cookies or storage, and no reach into the shell', async () => {
  const { browser } = await import('./lib.ts');
  await withStack(async (stack) => {
    const { linkToken } = await push(stack, `${root}/packages/games/hex`);
    const { joinUrl } = await createTable(stack, linkToken, 2, [1]);
    const b = await browser();
    try {
      const page = await b.newPage();
      const hits: string[] = [];
      page.on('request', (r) => r.url().includes('exfil') && hits.push(r.url()));
      await page.goto(joinUrl);
      await page.locator('input[name=nickname]').fill('csp');
      await page.locator('[data-testid=join]').click();
      await page.locator('[data-testid=seated]').waitFor();
      await page.frameLocator('iframe[data-testid=game-frame]').locator('[data-cell]').first().waitFor();
      const frame = page.frames().find((f) => f !== page.mainFrame())!;
      const res = await frame.goto(frame.url()).then((r) => r!.headers()['content-security-policy']);
      assert.match(res, /connect-src 'none'/);
      const probe = await frame.evaluate(async (api: string) => {
        const tryIt = async (f: () => unknown) => {
          try {
            await f();
            return 'allowed';
          } catch (e) {
            return 'blocked';
          }
        };
        return {
          origin: window.origin,
          fetch: await tryIt(() => fetch(`${api}/api/v1/games?exfil=1`)),
          beacon: navigator.sendBeacon(`${api}/exfil-beacon`, 'x') ? 'queued' : 'blocked',
          cookie: await tryIt(() => document.cookie),
          storage: await tryIt(() => localStorage.length),
          parent: await tryIt(() => window.parent.document.title),
        };
      }, stack.apiUrl);
      await page.waitForTimeout(500);
      assert.equal(probe.origin, 'null', 'the frame has an opaque origin');
      assert.equal(probe.fetch, 'blocked');
      assert.equal(probe.cookie, 'blocked');
      assert.equal(probe.storage, 'blocked');
      assert.equal(probe.parent, 'blocked');
      assert.deepEqual(hits, [], `requests left the frame: ${hits.join(', ')} (beacon: ${probe.beacon})`);
    } finally {
      await b.close();
    }
  });
});
