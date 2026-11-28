// One pool slot: loads the QuickJS WASM module once, then runs each call in a fresh QuickJS runtime.
import { parentPort, workerData } from 'node:worker_threads';
import { newQuickJSWASMModuleFromVariant } from 'quickjs-emscripten-core';
import variant from '@jitl/quickjs-wasmfile-release-sync';

export type Call = { id: number; bundle: string; op: string; argsJson: string; cpuMs: number };
export type Reply = { id: number; ok: true; value: string } | { id: number; ok: false; code: 'cpu' | 'memory' | 'stack' | 'error'; message: string };

const { memoryBytes, stackBytes } = workerData as { memoryBytes: number; stackBytes: number };
const QuickJS = await newQuickJSWASMModuleFromVariant(
  // The package's types resolve to its CJS shape under nodenext; at runtime the default export is the variant.
  variant as unknown as Parameters<typeof newQuickJSWASMModuleFromVariant>[0],
);

// Runs before the bundle, in the same fresh realm. QuickJS has no fetch, process or require to begin with.
const PRELUDE = `delete globalThis.Date;
Math.random = function random() { throw new Error('Math.random is not available to game rules; use the seeded rng from @boardgamecommons/core.'); };`;

function run({ id, bundle, op, argsJson, cpuMs }: Call): { reply: Reply; healthy: boolean } {
  const rt = QuickJS.newRuntime();
  rt.setMemoryLimit(memoryBytes);
  rt.setMaxStackSize(stackBytes);
  // The limit is this thread's CPU time, not the wall clock: on a busy host a descheduled slot isn't the game's fault.
  const start = process.threadCpuUsage();
  const budgetMicros = cpuMs * 1000;
  let interrupted = false;
  rt.setInterruptHandler(() => {
    const used = process.threadCpuUsage(start);
    return (interrupted = used.user + used.system > budgetMicros);
  });
  let reply: Reply;
  const ctx = rt.newContext();
  try {
    const r = ctx.evalCode(`${PRELUDE}\n${bundle}\n;globalThis.__bgc(${JSON.stringify(op)}, ${JSON.stringify(argsJson)})`, 'rules.js');
    if (r.error) {
      let err: any;
      try { err = ctx.dump(r.error); } catch { err = null; }
      r.error.dispose();
      const text = err && typeof err === 'object' ? `${err.name ?? ''}: ${err.message ?? ''}` : String(err);
      if (interrupted) reply = { id, ok: false, code: 'cpu', message: text };
      else if (err === null || /out of memory|string too long|invalid array length/i.test(text)) reply = { id, ok: false, code: 'memory', message: text };
      else if (/stack overflow|call stack/i.test(text)) reply = { id, ok: false, code: 'stack', message: text };
      else reply = { id, ok: false, code: 'error', message: err && typeof err === 'object' && err.message ? String(err.message) : String(err) };
    } else {
      const t = ctx.typeof(r.value);
      reply = t === 'string' ? { id, ok: true, value: ctx.getString(r.value) } : { id, ok: false, code: 'error', message: `The game's rules returned ${t} instead of text.` };
      r.value.dispose();
    }
  } catch (e) {
    reply = { id, ok: false, code: interrupted ? 'cpu' : 'memory', message: String(e) };
  }
  // A runtime left in a bad state by an attack can fail to free; the slot then restarts.
  try {
    ctx.dispose();
    rt.dispose();
    return { reply, healthy: true };
  } catch {
    return { reply, healthy: false };
  }
}

parentPort!.on('message', (call: Call) => {
  const { reply, healthy } = run(call);
  parentPort!.postMessage(reply);
  if (!healthy) process.exit(1);
});
// Warm the slot (first-call compile and allocation), so a respawned slot meets the 25 ms move limit at once.
run({ id: 0, bundle: 'globalThis.__bgc = () => "warm";', op: 'warm', argsJson: '{}', cpuMs: 1000 });
parentPort!.postMessage('ready');
