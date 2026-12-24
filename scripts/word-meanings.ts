// Writes packages/games/loaded-words/src/meanings.ts: a short row of numbers for each word, close together for words with much to do with
// each other. Run it after changing the word list.
//   node scripts/word-meanings.ts <vectors.txt>
// The vectors are GloVe's Wikipedia 2014 and Gigaword 5 set, 100 numbers a word, from https://nlp.stanford.edu/projects/glove/ (public domain,
// PDDL 1.0), one word a line. The file may hold only the words needed.
import { createReadStream, writeFileSync } from 'node:fs';
import { createInterface } from 'node:readline';
import { fileURLToPath } from 'node:url';
import { WORDS, wordAt } from '../packages/games/loaded-words/src/words.ts';

const KEEP = 24;
const out = fileURLToPath(new URL('../packages/games/loaded-words/src/meanings.ts', import.meta.url));
const from = process.argv[2];
if (!from) throw new Error('Say where the vectors are: node scripts/word-meanings.ts <vectors.txt>');

const wanted = new Map(WORDS.map((w, i) => [wordAt(i, 'us'), i]));
const rows: number[][] = [];
for await (const line of createInterface({ input: createReadStream(from) })) {
  const [word, ...nums] = line.split(' ');
  const i = wanted.get(word);
  if (i !== undefined) rows[i] = nums.map(Number);
}
const missing = WORDS.filter((_, i) => !rows[i]).map((w) => w.word);
if (missing.length) throw new Error(`No numbers for ${missing.join(', ')}`);

const dot = (a: number[], b: number[]) => a.reduce((n, x, i) => n + x * b[i], 0);
const unit = (a: number[]) => {
  const len = Math.sqrt(dot(a, a));
  return a.map((x) => x / len);
};
const width = rows[0].length;
const mean = Array.from({ length: width }, (_, k) => rows.reduce((n, r) => n + r[k], 0) / rows.length);
const words = rows.map((r) => unit(r.map((x, k) => x - mean[k])));

// The directions the words differ in most, one at a time (power iteration).
const cov = Array.from({ length: width }, (_, a) => Array.from({ length: width }, (_, b) => words.reduce((n, r) => n + r[a] * r[b], 0)));
const axes: number[][] = [];
for (let k = 0; k < KEEP; k++) {
  let v = unit(Array.from({ length: width }, (_, i) => Math.sin(i * 7 + k * 13 + 1)));
  for (let step = 0; step < 400; step++) {
    let next = cov.map((row) => dot(row, v));
    for (const a of axes) next = next.map((x, i) => x - dot(next, a) * a[i]);
    v = unit(next);
  }
  axes.push(v);
}
const short = words.map((r) => unit(axes.map((a) => dot(r, a))));

const sims: number[] = [];
short.forEach((a, i) => short.slice(0, i).forEach((b) => sims.push(dot(a, b))));
const middle = sims.reduce((n, x) => n + x, 0) / sims.length;
const spread = Math.sqrt(sims.reduce((n, x) => n + (x - middle) ** 2, 0) / sims.length);
const top = Math.max(...short.flat().map(Math.abs));

// One character a number: 40 levels either side of 'P'.
const text = short.map((r) => r.map((x) => String.fromCharCode(80 + Math.round((x / top) * 40))).join('').replaceAll('\\', ']').replaceAll('`', 'a'));
writeFileSync(out, `// What each word has to do with the others, for the bots. Written by scripts/word-meanings.ts from GloVe vectors (public domain, PDDL 1.0,
// https://nlp.stanford.edu/projects/glove/). Row n belongs to word n in words.ts, WIDTH characters a row. One
// string, because the host reads this file afresh for every move.
export const WIDTH = ${KEEP};
export const MEANINGS =
  ${JSON.stringify(text.join(''))};
/** The middle and the spread of the likeness of two words picked at random. */
export const MIDDLE = ${middle.toFixed(4)};
export const SPREAD = ${spread.toFixed(4)};
`);
console.log(`${text.length} words, ${KEEP} numbers each`);
