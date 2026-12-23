// The realm a game's rules run in on this device. A host runs them in QuickJS, and the same seed and moves must end in the
// same state here, so what a browser adds is taken away, and what it answers differently is replaced. local.test.ts compares the two.
//
// One gap can't be closed from here: browsers and QuickJS round the last digit of `**`, Math.log, Math.sin and their like
// differently (up to one answer in ten, and Math.hypot nearly half). bgc-engine tells Designers to keep them out of a game's state.
import { RULES_PRELUDE } from '@boardgamecommons/core/room';

/*! `order` below is a port of the sort in QuickJS (rqsort in cutils.c).

Copyright (c) 2017-2021 Fabrice Bellard
Copyright (c) 2017-2021 Charlie Gordon

Permission is hereby granted, free of charge, to any person obtaining a copy
of this software and associated documentation files (the "Software"), to deal
in the Software without restriction, including without limitation the rights
to use, copy, modify, merge, publish, distribute, sublicense, and/or sell
copies of the Software, and to permit persons to whom the Software is
furnished to do so, subject to the following conditions:

The above copyright notice and this permission notice shall be included in
all copies or substantial portions of the Software.

THE SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND, EXPRESS OR
IMPLIED, INCLUDING BUT NOT LIMITED TO THE WARRANTIES OF MERCHANTABILITY,
FITNESS FOR A PARTICULAR PURPOSE AND NONINFRINGEMENT. IN NO EVENT SHALL
THE AUTHORS OR COPYRIGHT HOLDERS BE LIABLE FOR ANY CLAIM, DAMAGES OR OTHER
LIABILITY, WHETHER IN AN ACTION OF CONTRACT, TORT OR OTHERWISE, ARISING FROM,
OUT OF OR IN CONNECTION WITH THE SOFTWARE OR THE USE OR OTHER DEALINGS IN
THE SOFTWARE.
*/

/** The globals QuickJS has. A test fails when an update changes them. */
export const GLOBALS = `
AggregateError Array ArrayBuffer BigInt BigInt64Array BigUint64Array Boolean DataView Error EvalError
FinalizationRegistry Float16Array Float32Array Float64Array Function Infinity Int16Array Int32Array Int8Array
InternalError Iterator JSON Map Math NaN Number Object Promise Proxy RangeError ReferenceError Reflect RegExp Set
SharedArrayBuffer String Symbol SyntaxError TypeError URIError Uint16Array Uint32Array Uint8Array Uint8ClampedArray
WeakMap WeakRef WeakSet decodeURI decodeURIComponent encodeURI encodeURIComponent escape eval globalThis isFinite
isNaN parseFloat parseInt undefined unescape
`.trim().split(/\s+/);

/** What browsers have on objects that QuickJS has too. A game that needs one of these fails on the host before it is
 * published, so one that a newer browser adds matters only to rules that look for it. */
const EXTRA = {
  Array: ['fromAsync'],
  Error: ['captureStackTrace', 'stackTraceLimit', 'prepareStackTrace'],
  Iterator: ['zip', 'zipKeyed'],
  JSON: ['isRawJSON', 'rawJSON'],
  RegExp: ['$&', "$'", '$+', '$`', '$_', '$1', '$2', '$3', '$4', '$5', '$6', '$7', '$8', '$9', 'input', 'lastMatch', 'lastParen', 'leftContext', 'rightContext'],
  Uint8Array: ['fromBase64', 'fromHex'],
  'BigInt.prototype': ['toLocaleString'],
  'Iterator.prototype': ['join', 'includes'],
  'Uint8Array.prototype': ['setFromBase64', 'setFromHex', 'toBase64', 'toHex'],
};

const MATCH_QUICKJS = String.raw`(() => {
  const keep = new Set(${JSON.stringify(GLOBALS)});
  for (const [path, names] of Object.entries(${JSON.stringify(EXTRA)})) {
    const object = path.split('.').reduce((o, name) => o?.[name], globalThis);
    for (const name of names) if (object) delete object[name];
  }
  const put = (object, methods) => {
    for (const [name, value] of Object.entries(methods)) Object.defineProperty(object, name, { value, writable: true, configurable: true, enumerable: false });
  };

  // QuickJS has no locales: it compares code points, and prints numbers plainly.
  const { toUpperCase, toLowerCase } = String.prototype;
  put(String.prototype, {
    localeCompare(that) {
      const a = [...String(this).normalize()], b = [...String(that).normalize()];
      for (let i = 0; i < a.length && i < b.length; i++) if (a[i] !== b[i]) return a[i].codePointAt(0) - b[i].codePointAt(0);
      return Math.sign(a.length - b.length);
    },
    toLocaleUpperCase() { return toUpperCase.call(this); },
    toLocaleLowerCase() { return toLowerCase.call(this); },
  });
  const print = Number.prototype.toString;
  put(Number.prototype, { toLocaleString() { return print.call(this); } });

  // QuickJS's own sort, ported (licence above). A comparator that contradicts itself (a > b, or one that draws from the rng) gives an order, and asks
  // a number of questions, that depend on the algorithm.
  const order = (values, compare) => {
    const list = values.map((value, at) => ({ value, at }));
    const swap = (i, j) => { const kept = list[i]; list[i] = list[j]; list[j] = kept; };
    const swapBlock = (i, j, n) => { while (n-- > 0) swap(i++, j++); };
    const cmp = (i, j) => {
      const a = list[i], b = list[j];
      const said = Object.is(a.value, b.value) ? 0 : Number(compare(a.value, b.value));
      return said > 0 ? 1 : said < 0 ? -1 : Math.sign(a.at - b.at);
    };
    const middle = (a, b, c) => cmp(a, b) < 0 ? (cmp(b, c) < 0 ? b : cmp(a, c) < 0 ? c : a) : cmp(b, c) > 0 ? b : cmp(a, c) < 0 ? a : c;
    const stack = [[0, list.length]];
    while (stack.length) {
      let [start, count] = stack.pop();
      while (count > 6) {
        const quarter = count >> 2;
        swap(start, middle(start + quarter, start + 2 * quarter, start + 3 * quarter));
        const top = start + count;
        let i = start + 1, sameLow = i, j = top, sameHigh = top, c;
        for (;;) {
          while (i < j && (c = cmp(start, i)) >= 0) {
            if (c === 0) swap(sameLow++, i);
            i++;
          }
          while (i < --j && (c = cmp(start, j)) <= 0) if (c === 0) swap(--sameHigh, j);
          if (i >= j) break;
          swap(i++, j);
        }
        const low = i - sameLow, high = sameHigh - i;
        let n = Math.min(sameLow - start, low);
        swapBlock(start, i - n, n);
        n = Math.min(top - sameHigh, high);
        swapBlock(i, top - n, n);
        if (low > high) {
          stack.push([start, low]);
          start = top - high;
          count = high;
        } else {
          stack.push([top - high, high]);
          count = low;
        }
      }
      for (let i = start + 1; i < start + count; i++) for (let j = i; j > start && cmp(j - 1, j) > 0; j--) swap(j, j - 1);
    }
    return list.map(({ value }) => value);
  };
  const { sort, toSorted } = Array.prototype;
  put(Array.prototype, {
    sort(compare) {
      if (typeof compare !== 'function') return sort.call(this, compare);
      const values = [];
      let holes = 0, blanks = 0;
      const length = this.length;
      for (let i = 0; i < length; i++) {
        if (!(i in this)) holes++;
        else if (this[i] === undefined) blanks++;
        else values.push(this[i]);
      }
      const sorted = order(values, compare);
      for (let i = 0; i < length - holes; i++) this[i] = i < sorted.length ? sorted[i] : undefined;
      for (let i = length - holes; i < length; i++) delete this[i];
      return this;
    },
    toSorted(compare) { return typeof compare === 'function' ? Array.from(this).sort(compare) : toSorted.call(this, compare); },
  });

  for (let o = globalThis; o && o !== Object.prototype; o = Object.getPrototypeOf(o)) {
    for (const name of Object.getOwnPropertyNames(o)) {
      if (keep.has(name)) continue;
      try { if (delete o[name]) continue; } catch {}
      try { Object.defineProperty(o, name, { value: undefined }); } catch {}
    }
  }
})();`;

/** Runs before a game's rules, in a worker or a page that holds nothing else. */
export const REALM = `${MATCH_QUICKJS}\n${RULES_PRELUDE}`;
