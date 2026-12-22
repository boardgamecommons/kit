// The rules sandbox (PRD R-2, ADR 0001 D-1): creator code runs in QuickJS-in-WASM inside a warm pool of worker
// threads, caching one isolated runtime per bundle digest with LRU recycling. A hung or crashed slot respawns alone.
import { createHash } from 'node:crypto';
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
  run(bundle: string, op: string, argsJson: string, opts?: { cpuMs?: number; fresh?: boolean }): Promise<string>;
  close(): Promise<void>;
};

const MiB = 1024 * 1024;
// QuickJS checks its interrupt only between bytecodes, so one long builtin call (a huge Array.fill) can
// overrun the deadline. Past it by this much, the host terminates the whole slot and respawns it.
const WATCHDOG_GRACE_MS = 50;
// The watchdog reads the slot's own CPU time, so rules that are waiting for a turn on a busy machine are left alone: a bot
// killed for that would stall its table for good. A slot still going after this long is stopped whatever it has used.
const WATCHDOG_WALL_MS = 2000;
/** How far past its CPU budget a late slot may be before it counts as stuck in a builtin. */
const OVERRUN_MS = 10;
const DIGEST_CACHE_LIMIT = 16;

type Job = {
  id: number;
  digest: string;
  bundle: string;
  op: string;
  argsJson: string;
  cpuMs: number;
  fresh: boolean;
  resolve: (v: string) => void;
  reject: (e: SandboxError) => void;
};
type Slot = { worker: Worker; ready: boolean; job: Job | null; timer: NodeJS.Timeout | null; digests: Set<string> };

export function createSandboxPool(opts: { size?: number; cpuMs?: number; memoryBytes?: number; stackBytes?: number } = {}): SandboxPool {
  const { size = 4, cpuMs = 25, memoryBytes = 32 * MiB, stackBytes = 256 * 1024 } = opts;
  const queue: Job[] = [];
  const digestCache = new Map<string, string>();
  let nextId = 1;
  let closed = false;

  function digestOf(bundle: string): string {
    const cached = digestCache.get(bundle);
    if (cached !== undefined) return cached;
    const digest = createHash('sha256').update(bundle).digest('hex');
    if (digestCache.size >= DIGEST_CACHE_LIMIT) {
      const oldest = digestCache.keys().next().value;
      if (oldest !== undefined) digestCache.delete(oldest);
    }
    digestCache.set(bundle, digest);
    return digest;
  }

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
    const slot: Slot = { worker, ready: false, job: null, timer: null, digests: new Set() };
    worker.on('message', (m: 'ready' | Reply) => {
      if (m === 'ready') slot.ready = true;
      else {
        if (m.digests) slot.digests = new Set(m.digests);
        if (slot.job?.id === m.id) {
          finish(slot, m.ok ? { value: m.value } : { error: new SandboxError(m.code, m.code === 'error' ? m.message : limitMessage(m.code, slot.job.cpuMs)) });
        }
      }
      pump();
    });
    worker.on('error', (e: Error & { code?: string }) => {
      const code = e.code === 'ERR_WORKER_OUT_OF_MEMORY' ? 'memory' : 'crash';
      finish(slot, { error: new SandboxError(code, limitMessage(code, slot.job?.cpuMs ?? cpuMs)) });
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

  function pickSlot(job: Job): Slot | undefined {
    let fallback: Slot | undefined;
    for (const slot of slots) {
      if (!slot.ready || slot.job) continue;
      if (!job.fresh && slot.digests.has(job.digest)) return slot;
      if (!fallback || slot.digests.size < fallback.digests.size) fallback = slot;
    }
    return fallback;
  }

  function pump() {
    while (queue.length) {
      const slot = pickSlot(queue[0]);
      if (!slot) return;
      const job = queue.shift()!;
      slot.job = job;
      const hit = !job.fresh && slot.digests.has(job.digest);
      const call: Call = hit
        ? { id: job.id, digest: job.digest, op: job.op, argsJson: job.argsJson, cpuMs: job.cpuMs, fresh: false }
        : { id: job.id, digest: job.digest, bundle: job.bundle, op: job.op, argsJson: job.argsJson, cpuMs: job.cpuMs, fresh: job.fresh };
      const kill = () => {
        if (slot.job !== job) return;
        slot.ready = false; // no new job may land on a slot that is being terminated
        finish(slot, { error: new SandboxError('cpu', limitMessage('cpu', job.cpuMs)) });
        void slot.worker.terminate();
      };
      const budget = job.cpuMs + WATCHDOG_GRACE_MS;
      const usedMs = (from?: NodeJS.CpuUsage) => slot.worker.cpuUsage(from).then((u) => (u.user + u.system) / 1000);
      const base = slot.worker.cpuUsage().catch(() => undefined);
      const began = performance.now();
      const watch = async () => {
        const wall = performance.now() - began;
        if (wall >= budget + WATCHDOG_WALL_MS) return kill();
        // No answer in a grace period means one long builtin call: stop it.
        const used = await Promise.race([base.then(usedMs), new Promise<number>((done) => setTimeout(done, WATCHDOG_GRACE_MS, Infinity).unref())]).catch(() => Infinity);
        if (used >= job.cpuMs + OVERRUN_MS) return kill();
        if (slot.job === job) slot.timer = setTimeout(watch, Math.max(5, job.cpuMs + OVERRUN_MS - used));
      };
      slot.timer = setTimeout(watch, budget);
      slot.worker.postMessage(call);
    }
  }

  const slots: Slot[] = [];
  for (let i = 0; i < size; i++) slots.push(spawn());

  return {
    run(bundle, op, argsJson, runOpts = {}) {
      if (closed) return Promise.reject(new SandboxError('crash', 'The rules sandbox has shut down.'));
      const digest = digestOf(bundle);
      return new Promise((resolve, reject) => {
        queue.push({ id: nextId++, digest, bundle, op, argsJson, cpuMs: runOpts.cpuMs ?? cpuMs, fresh: !!runOpts.fresh, resolve, reject });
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
