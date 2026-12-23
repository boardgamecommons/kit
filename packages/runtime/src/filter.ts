// Whether a nickname or chat message holds a refused word (boardgamecommons#98). The words are in filter-words.ts.
// It refuses the text rather than starring words out, so what a table shows is always what its writer sent.
import { ALLOWED, ANYWHERE, DISGUISED, JOINED, OTHER_LANGUAGES, PHRASES, SPLIT, WHOLE } from './filter-words.ts';

/** Characters people type in place of a letter. Several letters may share one: 1 is an i or an l. */
const SWAPS: Record<string, string> = { a: '4@', b: '8', e: '3', g: '9', i: '1!|', l: '1|', o: '0', s: '5$', t: '7+', u: 'v' };
/** Cyrillic and Greek letters that look like Latin ones. */
const LOOKALIKES: Record<string, string> = {
  а: 'a', в: 'b', с: 'c', е: 'e', н: 'h', і: 'i', ј: 'j', к: 'k', м: 'm', о: 'o', р: 'p', ѕ: 's', т: 't', у: 'y', х: 'x',
  α: 'a', β: 'b', ε: 'e', ι: 'i', κ: 'k', ν: 'v', ο: 'o', ρ: 'p', τ: 't', υ: 'u', χ: 'x',
};
const ODD_LETTERS: Record<string, string> = { ß: 'ss', æ: 'ae', œ: 'oe', ø: 'o', ł: 'l', đ: 'd', ð: 'd', ı: 'i', ƒ: 'f' };

/** Lower case, without accents, invisible characters, or letters borrowed from other alphabets to dodge the list. */
function fold(text: string): string {
  const plain = text.normalize('NFKD').replace(/[\p{M}\p{Cf}]/gu, '').toLowerCase().replace(/[ßæœøłđðıƒ]/g, (c) => ODD_LETTERS[c]);
  // A word written wholly in Cyrillic or Greek is a word in that language, not a disguise.
  return plain.replace(/\p{L}+/gu, (w) => (/[a-z]/.test(w) ? [...w].map((c) => LOOKALIKES[c] ?? c).join('') : w));
}

/** One word as a pattern: each letter may be swapped, starred or stretched. */
// Entries are folded as messages are, which also takes accents off й and splits 한 into its parts.
const letters = (word: string) => [...fold(word)].map((c) => `[${c}${SWAPS[c] ?? ''}*]+`).join('');
const anywhere = new RegExp(ANYWHERE.map(letters).join('|'), 'g');
const any = (words: string[]) => `(?:${words.map(letters).join('|')})`;
const joined = JOINED.map(({ word, before, after }) => `${any(before)}?${letters(word)}${any(after)}?`);
const whole = new RegExp(`^(?:${[...[...ANYWHERE, ...WHOLE, ...OTHER_LANGUAGES].map(letters), ...joined].join('|')})[s5$]?$`);
const disguised = new RegExp(`^${any(DISGUISED)}[s5$]?$`);
const split = new RegExp(`^${any(SPLIT)}[s5$]?$`);
/** f***, with the rest of the word starred out. */
const BLANKED = /^[fcs]\*{3}(?:s|ed|er|ing|ty)?$/;
const GAP = '[^\\p{L}\\p{N}]+';
const phrases = new RegExp(`(?<![\\p{L}\\p{N}])(?:${PHRASES.map((p) => p.split(' ').map(letters).join(GAP)).join('|')})(?![\\p{L}\\p{N}])`, 'u');
/** Taken out before anything else is looked for, so only the exact ordinary word is let through. */
const allowed = new RegExp(`(?<![\\p{L}\\p{N}])(?:${ALLOWED.map((p) => p.split(' ').join(GAP)).join('|')})\\p{N}*(?![\\p{L}\\p{N}])`, 'gu');

const WORD = /[\p{L}\p{N}@$!|+*]+/gu;
const letterCount = (s: string) => s.match(/\p{L}/gu)?.length ?? 0;

const unstarred = (word: string) => word.replace(/^\*+|\*+$/g, ''); // *it* is emphasis
const badWhole = (word: string) => letterCount(word) >= 2 && whole.test(unstarred(word));

function badWord(raw: string): boolean {
  if (BLANKED.test(raw)) return true;
  const word = unstarred(raw);
  if (letterCount(word) < (word.includes('*') ? 2 : 1)) return false; // a score, or a row of stars
  const bare = word.replace(/^[^\p{L}@$]+|[^\p{L}$]+$/gu, ''); // slut69, or slut!!
  if (whole.test(word) || whole.test(bare) || (disguised.test(bare) && !/^\p{L}+$/u.test(bare))) return true;
  for (const [hit] of word.matchAll(anywhere)) if (letterCount(hit) >= 2) return true;
  return false;
}

/** True when `text` holds a word or phrase that public tables refuse. */
export function isRefused(text: string): boolean {
  const folded = fold(text).replace(allowed, ' ');
  if (phrases.test(folded)) return true;
  const words = folded.match(WORD) ?? [];
  if (words.some(badWord)) return true;
  if (words.some((w, i) => i > 0 && letterCount(words[i - 1]) >= 2 && letterCount(w) >= 2 && split.test(words[i - 1] + w))) return true;
  // One word broken up with punctuation, as in f.u.c.k or fu-ck. Whole words only: "push.it's" is two words.
  if (folded.split(/\s+/).some((chunk) => badWhole(chunk.replace(/[^\p{L}\p{N}@$!|+*]/gu, '')))) return true;
  // Letters spaced out one by one.
  let run = '';
  for (const w of [...words, '  ']) {
    if ([...w].length === 1) run += w;
    else {
      if (run.length > 2 && badWord(run)) return true;
      run = '';
    }
  }
  return false;
}

