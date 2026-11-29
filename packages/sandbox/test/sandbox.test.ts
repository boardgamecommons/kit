import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import { performance } from 'node:perf_hooks';
import { createSandboxPool, SandboxError } from '../src/index.ts';

const bundle = (body: string) => `globalThis.__bgc = (op, argsJson) => { ${body} };`;
const OK = bundle(`return JSON.stringify({ op, args: JSON.parse(argsJson) });`);
const ATTACKS = {
  loop: bundle(`for (;;) {}`),
  // The hostile fixture's bomb: each Array.fill is one long native call, so the watchdog stops it on time.
  memory: bundle(`const hoard = []; for (;;) hoard.push(new Array(1000000).fill(hoard.length));`),
  typed: bundle(`const hoard = []; for (;;) hoard.push(new Uint8Array(1 << 20));`),
  string: bundle(`let s = 'x'; for (;;) s += s;`),
  stack: bundle(`const dive = (d) => dive(d + 1) + 1; return String(dive(0));`),
};
const EXPECT: Record<string, string[]> = { loop: ['cpu'], memory: ['cpu', 'memory'], typed: ['cpu', 'memory'], string: ['memory'], stack: ['stack'] };

const pool = createSandboxPool({ size: 2 });
after(() => pool.close());

async function timed<T>(p: Promise<T>) {
  const t = performance.now();
  const r = await p.then((value) => ({ value }), (error) => ({ error }));
  return { ...r, ms: performance.now() - t } as { value?: T; error?: SandboxError; ms: number };
}

// Both slots are live when two ~20 ms calls run side by side rather than one after the other.
// The sandbox has no clock, so the spin counts loop turns. A dead slot fails every attempt; a busy CI runner only
// spoils some, so the window is long enough for a clean attempt (2 s failed 1 run in 6 on GitHub's runners).
const RECOVERY_WINDOW_MS = 10_000;
const SPIN = bundle(`let i = 0; while (i < 8e5) i++; return 'done';`);
async function bothSlotsLive() {
  const t = performance.now();
  while (performance.now() - t < RECOVERY_WINDOW_MS) {
    const one = await timed(pool.run(SPIN, 'spin', '{}', { cpuMs: 200 }));
    const two = await timed(Promise.all([0, 1].map(() => pool.run(SPIN, 'spin', '{}', { cpuMs: 200 }))));
    if (one.value && two.value && two.ms < one.ms * 1.5) return performance.now() - t;
  }
  throw new Error('a slot never came back');
}

test('a normal call returns the bundle result', async () => {
  assert.equal(await pool.run(OK, 'apply', '{"a":1}'), '{"op":"apply","args":{"a":1}}');
});

for (const [name, src] of Object.entries(ATTACKS)) {
  test(`a ${name} attack is killed within its cap, a neighbour stays fast, and the slot recovers`, async () => {
    await bothSlotsLive();
    const attack = timed(pool.run(src, 'attack', '{}'));
    // Neighbour calls land on the other slot while the attack runs.
    const neighbour: number[] = [];
    for (let i = 0; i < 5; i++) {
      const r = await timed(pool.run(OK, 'ok', String(i)));
      assert.ok(r.value, `neighbour call ${i} failed: ${r.error?.message}`);
      neighbour.push(r.ms);
    }
    const killed = await attack;
    assert.ok(killed.error instanceof SandboxError, 'the attack is refused');
    assert.ok(EXPECT[name].includes(killed.error.code), `${killed.error.code}: ${killed.error.message}`);
    assert.match(killed.error.message, /limit/);
    console.log(`${name}: killed in ${killed.ms.toFixed(1)} ms (${killed.error.code}: ${killed.error.message}); neighbour ${neighbour.map((n) => n.toFixed(2)).join(', ')} ms`);
    assert.ok(killed.ms < 100, `killed in ${killed.ms} ms`);
    assert.ok(Math.max(...neighbour) < 50, `neighbour max ${Math.max(...neighbour)} ms`);
    console.log(`${name}: both slots live again within ${(await bothSlotsLive()).toFixed(1)} ms`);
  });
}

test('creator code sees no network, no host process and no clock', async () => {
  const probe = bundle(`return JSON.stringify(Object.fromEntries(['fetch', 'WebSocket', 'XMLHttpRequest', 'process', 'require', 'Date'].map((k) => [k, typeof globalThis[k]])));`);
  assert.deepEqual(JSON.parse(await pool.run(probe, 'probe', '{}')), { fetch: 'undefined', WebSocket: 'undefined', XMLHttpRequest: 'undefined', process: 'undefined', require: 'undefined', Date: 'undefined' });
  await assert.rejects(pool.run(bundle(`return String(Math.random());`), 'r', '{}'), (e: SandboxError) => e.code === 'error' && /Math\.random/.test(e.message));
});

test('a thrown error maps to code error with its message; a non-string result is refused', async () => {
  await assert.rejects(pool.run(bundle(`throw new Error('No such card.');`), 'x', '{}'), (e: SandboxError) => e.code === 'error' && e.message === 'No such card.');
  await assert.rejects(pool.run(bundle(`return 42;`), 'x', '{}'), (e: SandboxError) => e.code === 'error');
});

test('per-call cpuMs gives a bot a bigger budget than a move', async () => {
  const spin = bundle(`let i = 0; while (i < 3e6) i++; return String(i);`);
  const slow = await timed(pool.run(spin, 'bot', '{}', { cpuMs: 2000 }));
  assert.equal(slow.value, '3000000');
  console.log(`bot-sized call took ${slow.ms.toFixed(1)} ms under a 2000 ms cap`);
  const tight = await timed(pool.run(bundle(`for (;;) {}`), 'bot', '{}', { cpuMs: 5 }));
  assert.equal(tight.error?.code, 'cpu');
  assert.match(tight.error!.message, /5 ms/);
});

test('1,000 sequential normal calls', async () => {
  const t = performance.now();
  for (let i = 0; i < 1000; i++) await pool.run(OK, 'ok', String(i));
  const mean = (performance.now() - t) / 1000;
  console.log(`1000 sequential calls: ${mean.toFixed(3)} ms per call`);
  assert.ok(mean < 5, `mean ${mean} ms`);
});
