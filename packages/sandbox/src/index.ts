// The rules sandbox (PRD R-2, ADR 0001 D-1): creator code runs in QuickJS-in-WASM, one fresh runtime per
// call, inside a warm pool of worker threads. A hung or crashed slot is terminated and respawned alone.
import { Worker } from 'node:worker_threads';
import type { Call, Reply } from './worker.ts';

export type SandboxErrorCode = 'cpu' | 'memory' | 'stack' | 'crash' | 'error';

export class SandboxError extends Error {
  code: SandboxErrorCode;
  constructor(code: SandboxErrorCode, message: string) {
    super(message);
    this.name = 'SandboxError';
    this.code = code;
  }
}

export type SandboxPool = {
  run(bundle: string, op: string, argsJson: string, opts?: { cpuMs?: number }): Promise<string>;
  close(): Promise<void>;
};

const MiB = 1024 * 1024;
// QuickJS checks its interrupt only between bytecodes, so one long builtin call (a huge Array.fill) can
// overrun the deadline. Past it by this much, the host terminates the whole slot and respawns it.
const WATCHDOG_GRACE_MS = 50;

type Job = { call: Call; resolve: (v: string) => void; reject: (e: SandboxError) => void };
type Slot = { worker: Worker; ready: boolean; job: Job | null; timer: NodeJS.Timeout | null };

export function createSandboxPool(opts: { size?: number; cpuMs?: number; memoryBytes?: number; stackBytes?: number } = {}): SandboxPool {
  const { size = 4, cpuMs = 25, memoryBytes = 32 * MiB, stackBytes = 256 * 1024 } = opts;
  const queue: Job[] = [];
  let nextId = 1;
  let closed = false;

  const limitMessage = (code: SandboxErrorCode, ms: number) =>
    code === 'cpu' ? `The game's rules ran past their ${ms} ms time limit and were stopped.`
    : code === 'memory' ? `The game's rules used more than their ${Math.round(memoryBytes / MiB)} MiB memory limit and were stopped.`
    : code === 'stack' ? `The game's rules nested calls past their ${Math.round(stackBytes / 1024)} KiB stack limit and were stopped.`
    : `The game's rules crashed their sandbox and were stopped.`;

  function finish(slot: Slot, outcome: { value: string } | { error: SandboxError }) {
    const job = slot.job;
    if (slot.timer) clearTimeout(slot.timer);
    slot.job = null;
    slot.timer = null;
    if (job) 'value' in outcome ? job.resolve(outcome.value) : job.reject(outcome.error);
  }

  function spawn(): Slot {
    const worker = new Worker(new URL(import.meta.url.endsWith('.ts') ? './worker.ts' : './worker.js', import.meta.url), // .js once compiled for npm
      {
      workerData: { memoryBytes, stackBytes },
      resourceLimits: { maxOldGenerationSizeMb: 64, maxYoungGenerationSizeMb: 16 },
    });
    const slot: Slot = { worker, ready: false, job: null, timer: null };
    worker.on('message', (m: 'ready' | Reply) => {
      if (m === 'ready') slot.ready = true;
      else if (slot.job?.call.id === m.id) {
        finish(slot, m.ok ? { value: m.value } : { error: new SandboxError(m.code, m.code === 'error' ? m.message : limitMessage(m.code, slot.job.call.cpuMs)) });
      }
      pump();
    });
    worker.on('error', (e: Error & { code?: string }) => {
      const code = e.code === 'ERR_WORKER_OUT_OF_MEMORY' ? 'memory' : 'crash';
      finish(slot, { error: new SandboxError(code, limitMessage(code, slot.job?.call.cpuMs ?? cpuMs)) });
    });
    worker.on('exit', () => {
      // Covers terminate() by the watchdog, a V8 out-of-memory, a WASM abort and a slot that failed to free.
      finish(slot, { error: new SandboxError('crash', limitMessage('crash', cpuMs)) });
      if (closed) return;
      slots[slots.indexOf(slot)] = spawn();
      pump();
    });
    return slot;
  }

  function pump() {
    for (const slot of slots) {
      if (!queue.length) return;
      if (!slot.ready || slot.job) continue;
      const job = queue.shift()!;
      slot.job = job;
      slot.timer = setTimeout(() => {
        slot.ready = false; // no new job may land on a slot that is being terminated
        finish(slot, { error: new SandboxError('cpu', limitMessage('cpu', job.call.cpuMs)) });
        void slot.worker.terminate();
      }, job.call.cpuMs + WATCHDOG_GRACE_MS);
      slot.worker.postMessage(job.call);
    }
  }

  const slots: Slot[] = [];
  for (let i = 0; i < size; i++) slots.push(spawn());

  return {
    run(bundle, op, argsJson, runOpts = {}) {
      if (closed) return Promise.reject(new SandboxError('crash', 'The rules sandbox has shut down.'));
      return new Promise((resolve, reject) => {
        queue.push({ call: { id: nextId++, bundle, op, argsJson, cpuMs: runOpts.cpuMs ?? cpuMs }, resolve, reject });
        pump();
      });
    },
    async close() {
      closed = true;
      for (const job of queue.splice(0)) job.reject(new SandboxError('crash', 'The rules sandbox has shut down.'));
      await Promise.all(slots.map((s) => s.worker.terminate()));
    },
  };
}
