// Builds the hosted host's QuickJS (packages/host/src/quickjs-metered.wasm): the Reference host's engine with a fuel
// counter compiled in. QuickJS checks its own time limit only between bytecodes, so one Array.fill or sort can hold a
// thread for seconds, and a Worker has no clock or second thread to stop it with. Here every function call, every turn
// of every loop and every 64 bytes of a bulk copy costs one unit of fuel, built-ins included, and running out traps.
// Usage: node scripts/meter-quickjs.ts [--check]   (packages/host/test/rules.test.ts runs --check)
import { readFileSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const out = join(resolve(import.meta.dirname, '..'), 'packages/host/src/quickjs-metered.wasm');
const wasm = readFileSync(fileURLToPath(import.meta.resolve('@jitl/quickjs-wasmfile-release-sync/wasm')));

/** An unsigned LEB128 number. */
function leb(n: number): number[] {
  const bytes = [];
  do {
    const low = n % 128;
    n = Math.floor(n / 128);
    bytes.push(n ? low | 0x80 : low);
  } while (n);
  return bytes;
}

class Reader {
  at: number;
  constructor(at = 0) { this.at = at; }
  byte() { return wasm[this.at++]; }
  u32() {
    let [n, scale, b] = [0, 1, 0];
    do {
      b = this.byte();
      n += (b & 0x7f) * scale;
      scale *= 128;
    } while (b & 0x80);
    return n;
  }
  /** Skips a LEB128 number of any width or sign. */
  skip(times = 1) { for (; times > 0; times--) while (this.byte() & 0x80); }
}

/** Moves past one instruction's immediates. An opcode it doesn't know stops the build: guessing would corrupt the code. */
function skipImmediates(r: Reader, op: number): number | undefined {
  if (op === 0x02 || op === 0x03 || op === 0x04) r.skip(); // block, loop, if: a block type
  else if (op === 0x0c || op === 0x0d || op === 0x10 || (op >= 0x20 && op <= 0x26) || op === 0xd2) r.skip(); // one index
  else if (op === 0x0e) r.skip(r.u32() + 1); // br_table
  else if (op === 0x11) r.skip(2); // call_indirect
  else if (op === 0x1c) r.skip(r.u32()); // typed select
  else if (op >= 0x28 && op <= 0x3e) r.skip(2); // loads and stores
  else if (op === 0x3f || op === 0x40 || op === 0x41 || op === 0x42 || op === 0xd0) r.skip(); // memory.size and .grow, integer constants, ref.null
  else if (op === 0x43) r.at += 4;
  else if (op === 0x44) r.at += 8;
  else if (op === 0xfc) {
    const sub = r.u32();
    if (sub > 17) throw new Error(`Unknown instruction 0xfc ${sub} at ${r.at}.`);
    if (sub >= 8) r.skip([8, 10, 12, 14].includes(sub) ? 2 : 1);
    return sub;
  } else if (!(op <= 0x01 || op === 0x05 || op === 0x0b || op === 0x0f || op === 0x1a || op === 0x1b || (op >= 0x45 && op <= 0xc4) || op === 0xd1)) {
    throw new Error(`Unknown instruction 0x${op.toString(16)} at ${r.at}.`);
  }
}

// Read the sections, and count what the additions are numbered after.
const sections: { id: number; start: number; end: number }[] = [];
for (const r = new Reader(8); r.at < wasm.length;) {
  const id = r.byte();
  const size = r.u32();
  sections.push({ id, start: r.at, end: r.at + size });
  r.at += size;
}
const count = (id: number) => {
  const s = sections.find((x) => x.id === id);
  if (!s) throw new Error(`The engine has no section ${id}.`);
  return new Reader(s.start).u32();
};
let importedFunctions = 0;
{
  const r = new Reader(sections.find((s) => s.id === 2)!.start);
  for (let n = r.u32(); n > 0; n--) {
    for (let name = 0; name < 2; name++) { // the module's name, then the import's
      const length = r.u32();
      r.at += length;
    }
    const kind = r.byte();
    if (kind === 0) { importedFunctions++; r.skip(); }
    else if (kind === 2) r.skip(r.byte() & 1 ? 2 : 1);
    else throw new Error(`Unexpected import kind ${kind}.`);
  }
}
const fuel = leb(count(6));
const burnBytes = leb(importedFunctions + count(3));

const STOP_IF_EMPTY = [0x23, ...fuel, 0x41, 0, 0x48, 0x04, 0x40, 0x00, 0x0b]; // global.get, i32.const 0, i32.lt_s, if, unreachable, end
const BURN = [0x23, ...fuel, 0x41, 1, 0x6b, 0x24, ...fuel, ...STOP_IF_EMPTY]; // fuel -= 1
// (param bytes) (result i32): fuel -= bytes >>> 6, and hand the byte count back.
const BURN_BYTES = [0, 0x23, ...fuel, 0x20, 0, 0x41, 6, 0x76, 0x6b, 0x24, ...fuel, ...STOP_IF_EMPTY, 0x20, 0, 0x0b];

const metered = { functions: 0, loops: 0, bulk: 0 };
function meterBody(start: number, end: number): Buffer {
  const r = new Reader(start);
  for (let n = r.u32(); n > 0; n--) r.skip(2); // locals: a count and a type
  const parts: Uint8Array[] = [wasm.subarray(start, r.at), Buffer.from(BURN)];
  metered.functions++;
  let from = r.at;
  while (r.at < end) {
    const at = r.at;
    const op = r.byte();
    const sub = skipImmediates(r, op);
    if (op === 0x03) {
      parts.push(wasm.subarray(from, r.at), Buffer.from(BURN));
      from = r.at;
      metered.loops++;
    } else if (op === 0xfc && (sub === 10 || sub === 11)) {
      // memory.copy and memory.fill: the byte count is on top of the stack.
      parts.push(wasm.subarray(from, at), Buffer.from([0x10, ...burnBytes]));
      from = at;
      metered.bulk++;
    }
  }
  if (r.at !== end) throw new Error(`A function body ended at ${r.at}, not ${end}.`);
  parts.push(wasm.subarray(from, end));
  return Buffer.concat(parts);
}

const sized = (b: Uint8Array | number[]) => Buffer.concat([Buffer.from(leb(b.length)), Buffer.from(b)]);
/** A section's own entries with one more after them. */
function append(s: { start: number; end: number }, entry: number[]): Buffer {
  const r = new Reader(s.start);
  const n = r.u32();
  return Buffer.concat([Buffer.from(leb(n + 1)), wasm.subarray(r.at, s.end), Buffer.from(entry)]);
}
const parts: Buffer[] = [wasm.subarray(0, 8)];
for (const s of sections) {
  let body: Buffer = wasm.subarray(s.start, s.end);
  if (s.id === 1) body = append(s, [0x60, 1, 0x7f, 1, 0x7f]);
  else if (s.id === 3) body = append(s, leb(count(1)));
  else if (s.id === 6) body = append(s, [0x7f, 1, 0x41, 0xff, 0xff, 0xff, 0xff, 0x07, 0x0b]); // mutable i32, 2^31 - 1 until the host sets it
  else if (s.id === 7) body = append(s, [4, ...Buffer.from('fuel'), 3, ...fuel]);
  else if (s.id === 10) {
    const r = new Reader(s.start);
    const n = r.u32();
    const bodies: Buffer[] = [];
    for (let i = 0; i < n; i++) {
      const size = r.u32();
      bodies.push(sized(meterBody(r.at, r.at + size)));
      r.at += size;
    }
    body = Buffer.concat([Buffer.from(leb(n + 1)), ...bodies, sized(BURN_BYTES)]);
  }
  parts.push(Buffer.from([s.id]), sized(body));
}
const bytes = Buffer.concat(parts);
if (!WebAssembly.validate(bytes)) throw new Error('The metered engine is not valid WebAssembly.');

const summary = `${metered.functions} functions, ${metered.loops} loops and ${metered.bulk} bulk copies metered, ${bytes.length} bytes`;
if (process.argv.includes('--check')) {
  if (!readFileSync(out).equals(bytes)) {
    console.error(`${out} is not what this script builds from the installed QuickJS. Run: node scripts/meter-quickjs.ts`);
    process.exit(1);
  }
  console.log(`metered QuickJS ok: ${summary}`);
} else {
  writeFileSync(out, bytes);
  console.log(`wrote ${out}: ${summary}`);
}
