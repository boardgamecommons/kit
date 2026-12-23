/// <reference path="./wasm.d.ts" />
// The hosted rules sandbox (PRD S-1): the Reference host's QuickJS realms (packages/sandbox/src/realm.ts), run inside
// this Worker. A Worker can neither read a clock while it computes nor stop its own thread, so the time limit is
// fuel, counted by the engine itself (scripts/meter-quickjs.ts): it covers built-ins, and a run costs the same
// wherever it runs. All tables in one isolate share one engine, and nothing awaits while rules run.
import { newQuickJSWASMModuleFromVariant, newVariant } from 'quickjs-emscripten-core';
import quickjs from '@jitl/quickjs-wasmfile-release-sync';
import { createRealms, limitMessage, type Outcome, type RealmCall, type Realms } from '@boardgamecommons/sandbox/realm';
import { HEALTH, HEALTH_RULES } from '@boardgamecommons/runtime/health';
import { fault, log } from '@boardgamecommons/runtime/log';
import { queue } from './queue.ts';
import metered from './quickjs-metered.wasm';

const MiB = 1024 * 1024;
/** Fuel for 1 ms: about what the Reference games burn on an idle laptop core. The slowest attack measured (printing
 * huge BigInts) burns a third of that, so it can hold a thread for about three times its limit, and no longer. */
export const FUEL_PER_MS = 100_000;
export const LIMITS = { memoryBytes: 32 * MiB, stackBytes: 256 * 1024 };
const MOVE_MS = 25;
const LOAD_MS = 1000;
// An isolate has 128 MB for the tables' engine, one admission's engine and everything else. An engine starts at 16 MiB
// and can't pass its maximum; WebAssembly memory never shrinks, so one that has grown past the keep size is replaced
// once the call is over.
const PAGE = 64 * 1024;
const ENGINE_MAX_BYTES = 56 * MiB;
const ENGINE_KEEP_BYTES = 40 * MiB;
const MAX_REALMS = 2;
/** Rules text kept so that a new realm doesn't wait for storage. The Reference games' are under 30,000 characters each. */
const MAX_TEXT_CHARS = 4 * MiB;
/** Rules that have used this much since the last pause let the isolate's other requests go first. */
const YIELD_MS = 25;

type Engine = { realms: Realms; memory: WebAssembly.Memory; burned(): number; dead: boolean };

async function newEngine({ maxBytes = ENGINE_MAX_BYTES, maxCalls }: { maxBytes?: number; maxCalls?: number } = {}): Promise<Engine> {
  const memory = new WebAssembly.Memory({ initial: (16 * MiB) / PAGE, maximum: maxBytes / PAGE });
  let fuel!: WebAssembly.Global;
  const engine = await newQuickJSWASMModuleFromVariant(newVariant(quickjs as unknown as Parameters<typeof newVariant>[0], {
    wasmMemory: memory,
    emscriptenModule: {
      instantiateWasm(imports: WebAssembly.Imports, ready: (instance: WebAssembly.Instance) => void) {
        const instance = new WebAssembly.Instance(metered, imports);
        fuel = instance.exports.fuel as WebAssembly.Global;
        ready(instance);
        return instance.exports;
      },
    } as object,
  }) as Parameters<typeof newQuickJSWASMModuleFromVariant>[0]);
  let allowed = 0;
  let burned = 0;
  const meter = {
    start(ms: number) {
      burned += allowed - Math.max(fuel.value, 0);
      fuel.value = allowed = Math.min(Math.ceil(ms * FUEL_PER_MS), 2 ** 31 - 1);
    },
    spent: () => fuel.value < 0,
  };
  meter.start(0);
  burned = 0;
  return {
    realms: createRealms(engine, LIMITS, meter, { maxRealms: MAX_REALMS, maxCalls, loadMs: LOAD_MS }),
    memory,
    burned: () => burned + allowed - Math.max(fuel.value, 0),
    dead: false,
  };
}

let current: Promise<Engine> | undefined;
let sincePause = 0;

/** Once rules have run for a while, lets the isolate's other requests go first. */
async function pause() {
  if (sincePause <= YIELD_MS) return;
  sincePause = 0;
  await new Promise((done) => setTimeout(done, 0));
}

/** A player sees which limit stopped the rules, not QuickJS's own words. */
const worded = (outcome: Outcome, ms: number): Outcome =>
  outcome.ok || outcome.code === 'error' ? outcome : { ...outcome, message: limitMessage(outcome.code, ms, LIMITS) };

/** One call on an engine, with what it cost. */
function runOn(engine: Engine, call: RealmCall): { outcome: Outcome; ms: number } {
  const before = engine.burned();
  const { outcome, healthy } = engine.realms.run(call);
  const ms = (engine.burned() - before) / FUEL_PER_MS;
  sincePause += ms;
  engine.dead = !healthy || engine.memory.buffer.byteLength > ENGINE_KEEP_BYTES;
  return { outcome: worded(outcome, call.cpuMs), ms };
}

/** Runs one call on this isolate's engine, and replaces an engine the call may have damaged or bloated. The other
 * games then load again on their next call: a realm is a cache, and rules can't count on one lasting. */
export async function runRules(call: RealmCall): Promise<{ outcome: Outcome; ms: number }> {
  await pause();
  let engine: Engine;
  do {
    current ??= newEngine().catch((e) => {
      current = undefined; // the next call tries again
      throw e;
    });
    engine = await current;
  } while (engine.dead);
  const result = runOn(engine, call);
  if (engine.dead) current = undefined;
  return result;
}

/** Runs one bundle with every call starting from the memory it had just after loading, so nothing a call leaves
 * behind reaches the next. It is a new realm per call without loading the bundle each time. Calls made together take
 * turns, so there is never more than one engine. */
export function freshRules(bundle: string): (op: string, argsJson: string, cpuMs: number) => Promise<{ outcome: Outcome; ms: number }> {
  const digest = 'fresh';
  let engine: Engine | undefined;
  let loaded: Uint8Array;
  const inTurn = queue();
  return (op, argsJson, cpuMs) => inTurn(async () => {
    await pause();
    let loadMs = 0;
    if (engine) {
      // Above what was loaded lies only free memory, which the engine never reads before it writes.
      new Uint8Array(engine.memory.buffer).set(loaded);
    } else {
      engine = await newEngine({ maxBytes: ENGINE_KEEP_BYTES, maxCalls: Infinity });
      const { fault } = engine.realms.load(digest, bundle);
      loadMs = engine.burned() / FUEL_PER_MS;
      sincePause += loadMs;
      if (fault) {
        engine = undefined;
        return { outcome: worded(fault, LOAD_MS), ms: loadMs };
      }
      const words = new BigUint64Array(engine.memory.buffer);
      let used = words.length;
      while (used > 0 && words[used - 1] === 0n) used--;
      loaded = new Uint8Array(engine.memory.buffer, 0, used * 8).slice();
    }
    const result = runOn(engine, { digest, op, argsJson, cpuMs });
    // A call that broke a limit took its realm with it.
    if (engine.dead || !engine.realms.digests().includes(digest)) engine = undefined;
    return { ...result, ms: result.ms + loadMs };
  });
}

export type Bundles = { get(key: string): Promise<{ text(): Promise<string> } | null> };
const texts = new Map<string, string>();

/** A version's rules text. Only a text that arrived is kept, so a storage failure is never remembered. */
async function rulesText(bundles: Bundles, version: string): Promise<string | null> {
  if (version === HEALTH) return HEALTH_RULES;
  let text = texts.get(version) ?? null;
  for (let attempt = 1; text === null; attempt++) {
    try {
      const object = await bundles.get(`bundle/${version}/rules.js`);
      if (!object) return null;
      text = await object.text();
    } catch (e) {
      if (attempt === 3) throw e;
      await new Promise((done) => setTimeout(done, 100 * attempt));
    }
  }
  texts.delete(version);
  texts.set(version, text);
  let kept = 0;
  for (const [key, { length }] of [...texts].reverse()) if ((kept += length) > MAX_TEXT_CHARS) texts.delete(key);
  return text;
}

export type RulesSandbox = {
  fetch(url: string, init: { body: string }): Promise<Response>;
  /** Allows this many ms for all the calls from now on, on top of each call's own limit. */
  allow(ms: number): void;
};

/** What MatchRoom calls as env.SANDBOX: POST {version, op, args, cpuMs}. 422 is the rules' fault, 503 is the host's. */
export function rulesSandbox(bundles: Bundles): RulesSandbox {
  let allowed = Infinity;
  return {
    allow(ms) {
      allowed = ms;
    },
    async fetch(_url, init) {
      const { version, op, args, cpuMs = MOVE_MS } = JSON.parse(init.body) as { version: string; op: string; args: string; cpuMs?: number };
      if (allowed <= 0) return Response.json({ error: "The game's rules took too long over one turn and were stopped.", code: 'turn' }, { status: 422 });
      let outcome: Outcome;
      try {
        const bundle = await rulesText(bundles, version);
        if (bundle === null) return Response.json({ error: `The rules for ${version} are missing.`, code: 'missing' }, { status: 422 });
        const result = await runRules({ digest: version, bundle, op, argsJson: args, cpuMs });
        allowed -= result.ms;
        outcome = result.outcome;
      } catch (e) {
        // Storage or the engine itself: whatever the rules do wrong is an outcome, never thrown.
        log('rules-unavailable', { version, op, ...fault(e) });
        return Response.json({ error: 'The host could not load this game. Try again.', code: 'host' }, { status: 503 });
      }
      return outcome.ok ? Response.json({ value: outcome.value }) : Response.json({ error: outcome.message, code: outcome.code }, { status: 422 });
    },
  };
}
