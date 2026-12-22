// The modules a game's Dynamic Worker is made of. Imports run in order, so the lockdown finishes before the rules load.

// What rules may see: the language itself. It is a list of what stays, so a global a later runtime adds is gone too.
// Left out on purpose: Date, Intl and Temporal (each can read the clock), WeakRef and FinalizationRegistry (each shows
// when garbage is collected), SharedArrayBuffer and Atomics (a timer when paired), WebAssembly, and every web API.
const KEEP = [
  'globalThis', 'undefined', 'NaN', 'Infinity', 'Object', 'Function', 'Array', 'Number', 'Boolean', 'String', 'Symbol', 'BigInt', 'Math', 'JSON',
  'Reflect', 'Proxy', 'Promise', 'RegExp', 'Map', 'Set', 'WeakMap', 'WeakSet', 'Iterator', 'parseInt', 'parseFloat', 'isNaN', 'isFinite',
  'decodeURI', 'decodeURIComponent', 'encodeURI', 'encodeURIComponent', 'escape', 'unescape', 'eval',
  'Error', 'AggregateError', 'EvalError', 'RangeError', 'ReferenceError', 'SyntaxError', 'TypeError', 'URIError',
  'ArrayBuffer', 'DataView', 'Int8Array', 'Uint8Array', 'Uint8ClampedArray', 'Int16Array', 'Uint16Array', 'Int32Array', 'Uint32Array',
  'BigInt64Array', 'BigUint64Array', 'Float32Array', 'Float64Array',
];

const LOCKDOWN = `const keep = new Set(${JSON.stringify(KEEP)});
for (let o = globalThis; o && o !== Object.prototype; o = Object.getPrototypeOf(o)) {
  for (const k of Object.getOwnPropertyNames(o)) {
    if (keep.has(k)) continue;
    if (!Reflect.deleteProperty(o, k)) Object.defineProperty(o, k, { value: undefined });
  }
}
Math.random = function random() { throw new Error('Math.random is not available to game rules; use the seeded rng from @boardgamecommons/core.'); };
for (const o of [Object.prototype, Array.prototype, String.prototype, Number.prototype, Boolean.prototype, RegExp.prototype, Map.prototype, Set.prototype, Math, JSON]) Object.freeze(o);
`;

const MAIN = `import { WorkerEntrypoint } from 'cloudflare:workers';
import './lockdown.js';
import './rules.js';
export class Rules extends WorkerEntrypoint {
  run(op, args) {
    try {
      if (typeof globalThis.__bgc !== 'function') return { error: 'globalThis.__bgc is not a function.' };
      const value = globalThis.__bgc(op, args);
      return typeof value === 'string' ? { value } : { error: "The game's rules returned " + typeof value + ' instead of text.' };
    } catch (e) {
      const text = e instanceof Error ? String(e.message) : String(e);
      if (e instanceof RangeError && /call stack/i.test(text)) return { error: "The game's rules nested calls past their stack limit and were stopped." };
      return { error: text };
    }
  }
}
`;

export const harness = (rules: string): Record<string, string> => ({ 'main.js': MAIN, 'lockdown.js': LOCKDOWN, 'rules.js': rules });
