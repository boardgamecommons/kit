// One QuickJS engine running rules bundles, each in its own realm (R-2): the part of the sandbox both hosts share.
// The Reference host runs it in worker threads (worker.ts), the hosted host inside its own Worker
// (packages/host/src/rules.ts). They differ only in the Meter: how a call's CPU time is counted.
import type { QuickJSContext, QuickJSHandle, QuickJSRuntime, QuickJSWASMModule } from 'quickjs-emscripten-core';

export type FaultCode = 'cpu' | 'memory' | 'stack' | 'error';
export type Outcome = { ok: true; value: string } | { ok: false; code: FaultCode; message: string };
export type Limits = { memoryBytes: number; stackBytes: number };
/** The most text one call may return, in UTF-8. A table's state is stored as one row, which holds 2 MB. */
export const MAX_RESULT_BYTES = 1024 * 1024;
const MAX_MESSAGE_CHARS = 1000;

/** Counts one call's CPU time. */
export type Meter = {
  /** Allows this many ms from now on. */
  start(ms: number): void;
  /** True once the rules have used up what `start` allowed. */
  spent(): boolean;
  /** Asked by QuickJS between bytecodes; true stops the rules. Leave it out if the engine stops by itself. */
  interrupt?: () => boolean;
};

const MiB = 1024 * 1024;
/** A character takes 1 to 3 bytes, so most text needs no counting. */
const tooLong = (text: string) => text.length * 3 > MAX_RESULT_BYTES && new TextEncoder().encode(text).length > MAX_RESULT_BYTES;
export const limitMessage = (code: FaultCode | 'crash', ms: number, { memoryBytes, stackBytes }: Limits) =>
  code === 'cpu' ? `The game's rules ran past their ${ms} ms time limit and were stopped.`
  : code === 'memory' ? `The game's rules used more than their ${Math.round(memoryBytes / MiB)} MiB memory limit and were stopped.`
  : code === 'stack' ? `The game's rules nested calls past their ${Math.round(stackBytes / 1024)} KiB stack limit and were stopped.`
  : `The game's rules crashed their sandbox and were stopped.`;

// Runs once per cached realm before the bundle. QuickJS has no fetch, process or require to begin with.
// Built-in prototypes and namespaces are frozen so calls on a warm context cannot pollute shared intrinsics.
const PRELUDE = `delete globalThis.Date;
Math.random = function random() { throw new Error('Math.random is not available to game rules; use the seeded rng from @boardgamecommons/core.'); };
for (const o of [Object.prototype, Array.prototype, String.prototype, Number.prototype, Boolean.prototype, RegExp.prototype, Map.prototype, Set.prototype, Math, JSON]) Object.freeze(o);`;

/** What freeing a realm, or loading one ahead of its first call, may cost apart from any call. */
const SETUP_MS = 1000;

type Realm = { rt: QuickJSRuntime; ctx: QuickJSContext; bgc: QuickJSHandle; calls: number };
export type RealmCall = { digest: string; bundle?: string; op: string; argsJson: string; cpuMs: number; fresh?: boolean };

export type Realms = {
  /** The bundles with a warm realm, oldest first. */
  digests(): string[];
  /** Loads a bundle into a warm realm, and says what went wrong if it can't. */
  load(digest: string, bundle: string): { fault?: Outcome; healthy: boolean };
  /** Runs one call. `healthy: false` means the engine may be damaged: throw it away and make another. */
  run(call: RealmCall): { outcome: Outcome; healthy: boolean };
};

/** `loadMs` gives loading a bundle a budget of its own. Without it, a call on a cold realm pays for the load too.
 * `maxCalls` is how many calls a realm answers before a new one takes over. */
export function createRealms(QuickJS: QuickJSWASMModule, limits: Limits, meter: Meter, { maxRealms, maxCalls = 1000, loadMs }: { maxRealms: number; maxCalls?: number; loadMs?: number }): Realms {
  const cache = new Map<string, Realm>();
  let healthy = true;

  /** Frees a realm. One left in a bad state by an attack can fail to free, and then the engine has to go. */
  function free(parts: { dispose(): void }[]) {
    if (!healthy) return;
    meter.start(SETUP_MS);
    try {
      for (const p of parts) p.dispose();
    } catch {
      healthy = false;
    }
  }
  function evict(digest: string) {
    const realm = cache.get(digest);
    cache.delete(digest);
    if (realm) free([realm.bgc, realm.ctx, realm.rt]);
  }

  /** Text the rules control, copied out only if it is short. */
  function shortText(ctx: QuickJSContext, handle: QuickJSHandle): string {
    if (ctx.typeof(handle) !== 'string') return '';
    return ctx.getProp(handle, 'length').consume((n) => ctx.getNumber(n)) > MAX_MESSAGE_CHARS ? '(a message too long to show)' : ctx.getString(handle);
  }
  /** Names what the rules threw. Reading it can run the rules' own getters, so the call's budget still applies. */
  function classify(ctx: QuickJSContext, thrown: QuickJSHandle): Outcome {
    const type = ctx.typeof(thrown);
    const isNull = type === 'object' && ctx.eq(thrown, ctx.null);
    let name = '';
    let message = '';
    if (!meter.spent()) {
      if (type === 'object' && !isNull) {
        name = ctx.getProp(thrown, 'name').consume((h) => shortText(ctx, h));
        message = ctx.getProp(thrown, 'message').consume((h) => shortText(ctx, h));
      } else if (type === 'string') message = shortText(ctx, thrown);
      else if (type === 'number') message = String(ctx.getNumber(thrown));
      else message = `The game's rules threw ${type}.`;
    }
    thrown.dispose();
    const text = `${name}: ${message}`;
    if (meter.spent()) return { ok: false, code: 'cpu', message: text };
    // QuickJS throws null when it has no memory left for an error.
    if (isNull || /out of memory|string too long|invalid array length/i.test(text)) return { ok: false, code: 'memory', message: text };
    if (/stack overflow|call stack/i.test(text)) return { ok: false, code: 'stack', message: text };
    return { ok: false, code: 'error', message: message || name || `The game's rules threw ${type}.` };
  }

  function open(bundle: string): Realm | Outcome {
    const rt = QuickJS.newRuntime();
    const owned: { dispose(): void }[] = [rt];
    try {
      rt.setMemoryLimit(limits.memoryBytes);
      rt.setMaxStackSize(limits.stackBytes);
      if (meter.interrupt) rt.setInterruptHandler(meter.interrupt);
      const ctx = rt.newContext();
      owned.unshift(ctx);
      const loaded = ctx.evalCode(`${PRELUDE}\n${bundle}`, 'rules.js');
      if (loaded.error) {
        const outcome = classify(ctx, loaded.error);
        free(owned);
        return outcome;
      }
      loaded.value.dispose();
      const bgc = ctx.getProp(ctx.global, '__bgc');
      owned.unshift(bgc);
      if (ctx.typeof(bgc) !== 'function') {
        free(owned);
        return { ok: false, code: 'error', message: 'globalThis.__bgc is not a function.' };
      }
      return { rt, ctx, bgc, calls: 0 };
    } catch (e) {
      const outcome = crashed(e);
      free(owned);
      return outcome;
    }
  }

  /** The engine itself threw: out of time under fuel, or out of memory where QuickJS can't say so. */
  function crashed(e: unknown): Outcome {
    if (!meter.interrupt) healthy = false; // a trap leaves the engine's own stack half unwound
    return { ok: false, code: meter.spent() ? 'cpu' : 'memory', message: String(e).slice(0, MAX_MESSAGE_CHARS) };
  }

  function memoryUsed({ rt, ctx }: Realm): number {
    return rt.computeMemoryUsage().consume((usage) => ctx.getProp(usage, 'memory_used_size').consume((n) => ctx.getNumber(n)));
  }

  return {
    digests: () => [...cache.keys()],
    load(digest, bundle) {
      evict(digest);
      meter.start(loadMs ?? SETUP_MS);
      const opened = open(bundle);
      if ('ok' in opened) return { fault: opened, healthy };
      // Measuring makes QuickJS's own bookkeeping, which must exist before a caller copies the engine's memory.
      try {
        memoryUsed(opened);
      } catch (e) {
        const fault = crashed(e);
        free([opened.bgc, opened.ctx, opened.rt]);
        return { fault, healthy };
      }
      cache.set(digest, opened);
      return { healthy };
    },
    run({ digest, bundle, op, argsJson, cpuMs, fresh }) {
      let realm = fresh ? undefined : cache.get(digest);
      if (realm) {
        cache.delete(digest); // set again below, as the newest
      } else {
        if (bundle === undefined) return { outcome: { ok: false, code: 'error', message: 'Missing rules bundle for uncached digest.' }, healthy };
        const oldest = cache.keys().next().value;
        if (!fresh && cache.size >= maxRealms && oldest !== undefined) evict(oldest);
        if (!healthy) return { outcome: { ok: false, code: 'memory', message: 'The engine could not free an old realm.' }, healthy };
        meter.start(loadMs ?? cpuMs);
        const opened = open(bundle);
        if ('ok' in opened) return { outcome: opened, healthy };
        realm = opened;
      }
      if (!fresh) cache.set(digest, realm);
      if (realm.calls || loadMs !== undefined) meter.start(cpuMs);

      const { ctx, bgc } = realm;
      const args: QuickJSHandle[] = [];
      let outcome: Outcome;
      let fatal = false;
      try {
        args.push(ctx.newString(op));
        args.push(ctx.newString(argsJson));
        const r = ctx.callFunction(bgc, ctx.undefined, ...args);
        if (r.error) outcome = classify(ctx, r.error);
        else {
          const type = ctx.typeof(r.value);
          if (type !== 'string') outcome = { ok: false, code: 'error', message: `The game's rules returned ${type} instead of text.` };
          else {
            // Checked before the text is copied out, then again in bytes.
            const value = ctx.getProp(r.value, 'length').consume((n) => ctx.getNumber(n)) > MAX_RESULT_BYTES ? null : ctx.getString(r.value);
            outcome = value === null || tooLong(value)
              ? { ok: false, code: 'error', message: `The game's rules returned more than ${MAX_RESULT_BYTES / MiB} MiB of text.` }
              : { ok: true, value };
          }
          r.value.dispose();
        }
      } catch (e) {
        fatal = true;
        outcome = crashed(e);
      }
      free(args);

      realm.calls++;
      let recycle = fresh || fatal || (!outcome.ok && outcome.code !== 'error') || realm.calls >= maxCalls;
      if (!recycle && healthy) {
        try {
          recycle = memoryUsed(realm) > limits.memoryBytes / 2;
        } catch (e) {
          crashed(e);
          recycle = true;
        }
      }
      if (fresh) free([realm.bgc, realm.ctx, realm.rt]);
      else if (recycle) evict(digest);
      return { outcome, healthy };
    },
  };
}
