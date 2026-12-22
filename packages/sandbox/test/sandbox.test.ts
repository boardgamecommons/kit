import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import { availableParallelism } from 'node:os';
import { performance } from 'node:perf_hooks';
import { Worker } from 'node:worker_threads';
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

test('rules waiting for a busy machine are not stopped: only their own CPU time counts', async () => {
  const single = createSandboxPool({ size: 1, cpuMs: 60 });
  // More spinning threads than cores, so the slot spends most of its life waiting.
  const hogs = Array.from({ length: availableParallelism() * 4 }, () => new Worker('for (;;);', { eval: true }));
  try {
    await Promise.all(hogs.map((h) => new Promise((up) => h.once('online', up))));
    const spin = bundle(`let i = 0; while (i < 6e5) i++; return 'done';`);
    let slowest = 0;
    for (let i = 0; i < 8; i++) {
      const r = await timed(single.run(spin, 'spin', '{}'));
      assert.equal(r.value, 'done', r.error?.message);
      slowest = Math.max(slowest, r.ms);
    }
    console.log(`slowest call on the busy machine: ${slowest.toFixed(0)} ms of wall clock under a 60 ms CPU limit`);
  } finally {
    await Promise.all([single.close(), ...hogs.map((h) => h.terminate())]);
  }
});

test('1,000 sequential normal calls', async () => {
  const t = performance.now();
  for (let i = 0; i < 1000; i++) await pool.run(OK, 'ok', String(i));
  const mean = (performance.now() - t) / 1000;
  console.log(`1000 sequential calls: ${mean.toFixed(3)} ms per call`);
  assert.ok(mean < 5, `mean ${mean} ms`);
});

test('two different bundles mutating globalThis stay isolated on the same worker slot', async () => {
  const single = createSandboxPool({ size: 1 });
  try {
    const bundleA = bundle(`if (op === 'set') globalThis.secret = 'from-A'; return String(globalThis.secret ?? 'none');`);
    const bundleB = bundle(`return String(globalThis.secret ?? 'none');`);
    assert.equal(await single.run(bundleA, 'set', '{}'), 'from-A');
    assert.equal(await single.run(bundleB, 'get', '{}'), 'none');
    assert.equal(await single.run(bundleA, 'get', '{}'), 'from-A');
  } finally {
    await single.close();
  }
});

test('fresh option runs in a clean context without reading or writing cached state', async () => {
  const single = createSandboxPool({ size: 1 });
  try {
    const stateful = bundle(`globalThis.count = (globalThis.count ?? 0) + 1; return String(globalThis.count);`);
    assert.equal(await single.run(stateful, 'inc', '{}'), '1');
    assert.equal(await single.run(stateful, 'inc', '{}'), '2');
    assert.equal(await single.run(stateful, 'inc', '{}', { fresh: true }), '1');
    assert.equal(await single.run(stateful, 'inc', '{}'), '3');
  } finally {
    await single.close();
  }
});

test('faulting calls evict the affected cache entry immediately', async () => {
  const single = createSandboxPool({ size: 1 });
  try {
    const cases: Array<[string, string, string[]]> = [
      ['loop', `for (;;) {}`, ['cpu']],
      ['memory', `const hoard = []; for (;;) hoard.push(new Array(1000000).fill(hoard.length));`, ['cpu', 'memory']],
      ['typed', `const hoard = []; for (;;) hoard.push(new Uint8Array(1 << 20));`, ['cpu', 'memory']],
      ['string', `let s = 'x'; for (;;) s += s;`, ['memory']],
      ['stack', `const dive = (d) => dive(d + 1) + 1; return String(dive(0));`, ['stack']],
    ];
    for (const [name, faultCode, expectedCodes] of cases) {
      const src = bundle(`
        if (op === 'mark') { globalThis.marker = '${name}'; return globalThis.marker; }
        if (op === 'fault') { ${faultCode} }
        return String(globalThis.marker ?? 'evicted');
      `);
      assert.equal(await single.run(src, 'mark', '{}'), name);
      assert.equal(await single.run(src, 'check', '{}'), name);
      const failed = await timed(single.run(src, 'fault', '{}'));
      assert.ok(failed.error instanceof SandboxError, `${name} should fail`);
      assert.ok(expectedCodes.includes(failed.error.code), `${name}: unexpected code ${failed.error.code}`);
      assert.ok(failed.ms < 100, `${name} failed in ${failed.ms} ms`);
      assert.equal(await single.run(src, 'check', '{}'), 'evicted', `${name} fault must evict cached runtime`);
    }
  } finally {
    await single.close();
  }
});

test('frozen built-in prototypes resist cross-call mutation', async () => {
  const single = createSandboxPool({ size: 1 });
  try {
    const mutator = bundle(`
      if (op === 'mutate') {
        try { Object.prototype.polluted = 'yes'; } catch {}
        try { Array.prototype.polluted = 'yes'; } catch {}
        try { Math.floor = () => 999; } catch {}
        try { JSON.stringify = () => '"hijacked"'; } catch {}
        return 'done';
      }
      return JSON.stringify({
        obj: ({}).polluted ?? null,
        arr: ([]).polluted ?? null,
        floor: Math.floor(3.9),
      });
    `);
    assert.equal(await single.run(mutator, 'mutate', '{}'), 'done');
    assert.deepEqual(JSON.parse(await single.run(mutator, 'check', '{}')), { obj: null, arr: null, floor: 3 });
  } finally {
    await single.close();
  }
});

test('persistent heap growth past the high-water mark recycles the cached runtime', async () => {
  const single = createSandboxPool({ size: 1, memoryBytes: 8 * 1024 * 1024 });
  try {
    const leaker = bundle(`
      if (op === 'mark') { globalThis.gen = (globalThis.gen ?? 0) + 1; return String(globalThis.gen); }
      if (op === 'leak') {
        globalThis.hoard = globalThis.hoard ?? [];
        globalThis.hoard.push(new Uint8Array(5 * 1024 * 1024));
        return String(globalThis.hoard.length);
      }
      return String(globalThis.gen ?? 0);
    `);
    assert.equal(await single.run(leaker, 'mark', '{}'), '1');
    assert.equal(await single.run(leaker, 'check', '{}'), '1');
    assert.equal(await single.run(leaker, 'leak', '{}'), '1');
    assert.equal(await single.run(leaker, 'check', '{}'), '0', 'runtime should have been evicted after crossing 50% memory high-water mark');
  } finally {
    await single.close();
  }
});

test('LRU cache evicts the least-recently-used bundle cleanly beyond capacity', async () => {
  const single = createSandboxPool({ size: 1 });
  try {
    const make = (n: number) => bundle(`
      if (op === 'mark') { globalThis.tag = 'b${n}'; return globalThis.tag; }
      return String(globalThis.tag ?? 'cold');
    `);
    const bundles = [0, 1, 2, 3, 4].map(make);
    for (let i = 0; i < 4; i++) assert.equal(await single.run(bundles[i], 'mark', '{}'), `b${i}`);
    // Touch bundle 0 so bundle 1 becomes the least-recently-used entry.
    assert.equal(await single.run(bundles[0], 'check', '{}'), 'b0');
    // Loading bundle 4 should evict bundle 1 while keeping bundle 0 warm.
    assert.equal(await single.run(bundles[4], 'mark', '{}'), 'b4');
    assert.equal(await single.run(bundles[0], 'check', '{}'), 'b0');
    assert.equal(await single.run(bundles[1], 'check', '{}'), 'cold');
  } finally {
    await single.close();
  }
});

test('200 sequential calls on a >= 30 KiB bundle stay fast via context caching', async () => {
  const padding = Array.from({ length: 800 }, (_, i) => `function helper_${i}(x) { return (x + ${i}) ^ ${(i * 31) & 0xff}; }`).join('\n');
  const largeBundle = `${padding}\nglobalThis.__bgc = (op, argsJson) => JSON.stringify({ op, v: helper_799(JSON.parse(argsJson).n) });`;
  assert.ok(Buffer.byteLength(largeBundle, 'utf8') >= 30 * 1024, 'bundle must be at least 30 KiB');
  // One warm-up call to populate the cache, then 200 sequential calls.
  assert.equal(await pool.run(largeBundle, 'step', '{"n":1}'), JSON.stringify({ op: 'step', v: (1 + 799) ^ ((799 * 31) & 0xff) }));
  const t = performance.now();
  for (let i = 0; i < 200; i++) {
    await pool.run(largeBundle, 'step', JSON.stringify({ n: i }));
  }
  const mean = (performance.now() - t) / 200;
  console.log(`200 sequential calls (${(Buffer.byteLength(largeBundle, 'utf8') / 1024).toFixed(1)} KiB bundle): ${mean.toFixed(3)} ms per call`);
  assert.ok(mean < 1.5, `expected mean < 1.5 ms, got ${mean.toFixed(3)} ms`);
});
