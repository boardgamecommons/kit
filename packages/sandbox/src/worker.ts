// One pool slot: loads the QuickJS WASM module once, then caches warm runtimes per bundle digest with LRU recycling.
import { parentPort, workerData } from 'node:worker_threads';
import { newQuickJSWASMModuleFromVariant, type QuickJSContext, type QuickJSHandle, type QuickJSRuntime } from 'quickjs-emscripten-core';
import variant from '@jitl/quickjs-wasmfile-release-sync';

export type Call = { id: number; digest: string; bundle?: string; op: string; argsJson: string; cpuMs: number; fresh?: boolean };
export type Reply =
  | { id: number; ok: true; value: string; digests?: string[] }
  | { id: number; ok: false; code: 'cpu' | 'memory' | 'stack' | 'error'; message: string; digests?: string[] };

const { memoryBytes, stackBytes } = workerData as { memoryBytes: number; stackBytes: number };
const QuickJS = await newQuickJSWASMModuleFromVariant(
  // The package's types resolve to its CJS shape under nodenext; at runtime the default export is the variant.
  variant as unknown as Parameters<typeof newQuickJSWASMModuleFromVariant>[0],
);

const MAX_CACHE_ENTRIES = 4;
const MAX_CALLS_PER_ENTRY = 1000;
const MEMORY_HIGH_WATER = Math.floor(memoryBytes * 0.5);

// Runs once per cached realm before the bundle. QuickJS has no fetch, process or require to begin with.
// Built-in prototypes and namespaces are frozen so calls on a warm context cannot pollute shared intrinsics.
const PRELUDE = `delete globalThis.Date;
Math.random = function random() { throw new Error('Math.random is not available to game rules; use the seeded rng from @boardgamecommons/core.'); };
for (const o of [Object.prototype, Array.prototype, String.prototype, Number.prototype, Boolean.prototype, RegExp.prototype, Map.prototype, Set.prototype, Math, JSON]) Object.freeze(o);`;

type CacheEntry = {
  rt: QuickJSRuntime;
  ctx: QuickJSContext;
  bgc: QuickJSHandle;
  calls: number;
};

const cache = new Map<string, CacheEntry>();

function disposeEntry(entry: CacheEntry): boolean {
  try {
    entry.bgc.dispose();
    entry.ctx.dispose();
    entry.rt.dispose();
    return true;
  } catch {
    return false;
  }
}

function evict(digest: string): boolean {
  const entry = cache.get(digest);
  if (!entry) return true;
  cache.delete(digest);
  return disposeEntry(entry);
}

function classifyError(ctx: QuickJSContext, errHandle: QuickJSHandle, interrupted: boolean): { code: 'cpu' | 'memory' | 'stack' | 'error'; message: string } {
  let err: any;
  try { err = ctx.dump(errHandle); } catch { err = null; }
  errHandle.dispose();
  const text = err && typeof err === 'object' ? `${err.name ?? ''}: ${err.message ?? ''}` : String(err);
  if (interrupted) return { code: 'cpu', message: text };
  if (err === null || /out of memory|string too long|invalid array length/i.test(text)) return { code: 'memory', message: text };
  if (/stack overflow|call stack/i.test(text)) return { code: 'stack', message: text };
  return { code: 'error', message: err && typeof err === 'object' && err.message ? String(err.message) : String(err) };
}

function memoryUsedBytes(rt: QuickJSRuntime): number {
  const memHandle = rt.computeMemoryUsage();
  try {
    const memCtx = rt.context;
    if (!memCtx) return 0;
    const prop = memCtx.getProp(memHandle, 'memory_used_size');
    try {
      return memCtx.getNumber(prop);
    } finally {
      prop.dispose();
    }
  } finally {
    memHandle.dispose();
  }
}

function run({ id, digest, bundle, op, argsJson, cpuMs, fresh }: Call): { reply: Reply; healthy: boolean } {
  let healthy = true;
  let entry = !fresh ? cache.get(digest) : undefined;
  let cached = false;
  let cacheChanged = false;

  // The limit is this thread's CPU time, not the wall clock: on a busy host a descheduled slot isn't the game's fault.
  const start = process.threadCpuUsage();
  const budgetMicros = cpuMs * 1000;
  let interrupted = false;
  const onInterrupt = () => {
    const used = process.threadCpuUsage(start);
    return (interrupted = used.user + used.system > budgetMicros);
  };

  if (entry) {
    // Refresh LRU position.
    cache.delete(digest);
    cache.set(digest, entry);
    cached = true;
    entry.rt.setInterruptHandler(onInterrupt);
  } else {
    if (bundle === undefined) {
      return { reply: { id, ok: false, code: 'error', message: 'Missing rules bundle for uncached digest.', digests: [...cache.keys()] }, healthy };
    }
    if (!fresh && cache.size >= MAX_CACHE_ENTRIES) {
      const oldest = cache.keys().next().value;
      if (oldest !== undefined) {
        if (!evict(oldest)) healthy = false;
        cacheChanged = true;
      }
    }

    const rt = QuickJS.newRuntime();
    rt.setMemoryLimit(memoryBytes);
    rt.setMaxStackSize(stackBytes);
    rt.setInterruptHandler(onInterrupt);
    const ctx = rt.newContext();
    let bgc: QuickJSHandle | null = null;
    try {
      const loaded = ctx.evalCode(`${PRELUDE}\n${bundle}`, 'rules.js');
      if (loaded.error) {
        const { code, message } = classifyError(ctx, loaded.error, interrupted);
        try { rt.removeInterruptHandler(); } catch { healthy = false; }
        try { ctx.dispose(); rt.dispose(); } catch { healthy = false; }
        return { reply: { id, ok: false, code, message, ...(cacheChanged ? { digests: [...cache.keys()] } : {}) }, healthy };
      }
      loaded.value.dispose();

      bgc = ctx.getProp(ctx.global, '__bgc');
      if (ctx.typeof(bgc) !== 'function') {
        bgc.dispose();
        bgc = null;
        try { rt.removeInterruptHandler(); } catch { healthy = false; }
        try { ctx.dispose(); rt.dispose(); } catch { healthy = false; }
        return { reply: { id, ok: false, code: 'error', message: 'globalThis.__bgc is not a function.', ...(cacheChanged ? { digests: [...cache.keys()] } : {}) }, healthy };
      }
      entry = { rt, ctx, bgc, calls: 0 };
      if (!fresh) {
        cache.set(digest, entry);
        cached = true;
        cacheChanged = true;
      }
    } catch (e) {
      try { rt.removeInterruptHandler(); } catch { healthy = false; }
      try {
        bgc?.dispose();
        ctx.dispose();
        rt.dispose();
      } catch {
        healthy = false;
      }
      return { reply: { id, ok: false, code: interrupted ? 'cpu' : 'memory', message: String(e), ...(cacheChanged ? { digests: [...cache.keys()] } : {}) }, healthy };
    }
  }

  let outcome: { ok: true; value: string } | { ok: false; code: 'cpu' | 'memory' | 'stack' | 'error'; message: string };
  let fatal = false;
  let opHandle: QuickJSHandle | null = null;
  let argsHandle: QuickJSHandle | null = null;
  try {
    opHandle = entry.ctx.newString(op);
    argsHandle = entry.ctx.newString(argsJson);
    const r = entry.ctx.callFunction(entry.bgc, entry.ctx.undefined, opHandle, argsHandle);
    if (r.error) {
      const { code, message } = classifyError(entry.ctx, r.error, interrupted);
      outcome = { ok: false, code, message };
    } else {
      const t = entry.ctx.typeof(r.value);
      outcome = t === 'string'
        ? { ok: true, value: entry.ctx.getString(r.value) }
        : { ok: false, code: 'error', message: `The game's rules returned ${t} instead of text.` };
      r.value.dispose();
    }
  } catch (e) {
    fatal = true;
    outcome = { ok: false, code: interrupted ? 'cpu' : 'memory', message: String(e) };
  } finally {
    try { argsHandle?.dispose(); } catch { fatal = true; }
    try { opHandle?.dispose(); } catch { fatal = true; }
    try { entry.rt.removeInterruptHandler(); } catch { fatal = true; }
  }

  entry.calls++;
  let shouldRecycle = fresh || fatal || (!outcome.ok && outcome.code !== 'error') || entry.calls >= MAX_CALLS_PER_ENTRY;
  if (!shouldRecycle) {
    try {
      if (memoryUsedBytes(entry.rt) > MEMORY_HIGH_WATER) shouldRecycle = true;
    } catch {
      shouldRecycle = true;
    }
  }

  if (shouldRecycle) {
    // A runtime left in a bad state by an attack can fail to free; the slot then restarts.
    if (cached) {
      if (!evict(digest)) healthy = false;
      cacheChanged = true;
    } else {
      if (!disposeEntry(entry)) healthy = false;
    }
  }

  return { reply: { id, ...outcome, ...(cacheChanged ? { digests: [...cache.keys()] } : {}) }, healthy };
}

parentPort!.on('message', (call: Call) => {
  const { reply, healthy } = run(call);
  parentPort!.postMessage(reply);
  if (!healthy) process.exit(1);
});
// Warm the slot (first-call compile and allocation), so a respawned slot meets the 25 ms move limit at once.
run({ id: 0, digest: '', bundle: 'globalThis.__bgc = () => "warm";', op: 'warm', argsJson: '{}', cpuMs: 1000, fresh: true });
parentPort!.postMessage('ready');
