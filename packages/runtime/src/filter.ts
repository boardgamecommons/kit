// Whether a nickname or chat message holds a refused word (boardgamecommons#98). The words are in filter-words.ts.
// It refuses the text rather than starring words out, so what a table shows is always what its writer sent.
import { ALLOWED, ANYWHERE, DISGUISED, JOINED, OTHER_LANGUAGES, PHRASES, SPLIT, SURNAMES, WHOLE } from './filter-words.ts';
import { couldHold, ends, isWhole, mostIn, shape, type Places, type Shape } from './match-letters.ts';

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

/** One word as a shape: each letter may be swapped, starred or stretched. Entries are folded as messages are, which also takes
 * accents off й and splits 한 into its parts. */
const letters = (word: string): Shape => shape([...fold(word)].map((c) => `${c}${SWAPS[c] ?? ''}*`));
/** Words by each character they can start with, so that only those are tried. */
function byFirst(words: string[]): Map<string, Shape[]> {
  const found = new Map<string, Shape[]>();
  for (const w of words.map(letters)) for (const [c, places] of w.fits) if (places & 1) found.set(c, [...(found.get(c) ?? []), w]);
  return found;
}
const anywhere = ANYWHERE.map(letters);
const joined = JOINED.map(({ word, before, after }) => ({ word: letters(word), before: before.map(letters), after: after.map(letters) }));
const whole = byFirst([...ANYWHERE, ...WHOLE, ...OTHER_LANGUAGES]);
const disguised = byFirst(DISGUISED);
const split = byFirst(SPLIT);
const PLURAL = 's5$';
/** f***, with the rest of the word starred out. */
const BLANKED = /^[fcs]\*{3}(?:s|ed|er|ing|ty)?$/;
const GAP = '[^\\p{L}\\p{N}]+';
const phrases = PHRASES.map((p) => p.split(' ').map(letters));
/** Taken out before anything else is looked for, so only the exact ordinary word is let through. */
const allowed = new RegExp(`(?<![\\p{L}\\p{N}])(?:${ALLOWED.map((p) => p.split(' ').join(GAP)).join('|')})\\p{N}*(?![\\p{L}\\p{N}])`, 'gu');
const surnames = new RegExp(`(?<![\\p{L}\\p{N}])(?:${SURNAMES.join('|')})(?![\\p{L}\\p{N}])`, 'gu');

const WORD = /[\p{L}\p{N}@$!|+*]+/gu;
const letterCount = (s: string) => s.match(/\p{L}/gu)?.length ?? 0;
const isLetter = (c: string) => /\p{L}/u.test(c);
const isLetterOrNumber = (c: string | undefined) => c !== undefined && /[\p{L}\p{N}]/u.test(c);

const unstarred = (word: string) => word.replace(/^\*+|\*+$/g, ''); // *it* is emphasis
const isAny = (shapes: Map<string, Shape[]>, word: string) => {
  const text = [...word];
  return !!shapes.get(text[0])?.some((w) => isWhole(w, text, PLURAL));
};

/** The places any of these words can end, or none. */
function endsOfAny(words: Shape[], text: string[], starts: Places): Places {
  const found: Places = new Array(text.length + 1).fill(false);
  for (const w of words) ends(w, text, starts)?.forEach((end, i) => (found[i] ||= end));
  return found;
}

/** bullshit, shithead, mybitch: a word from JOINED, alone or beside the neighbours it is known with. */
function isJoined(word: string): boolean {
  const text = [...word];
  const everywhere: Places = new Array(text.length + 1).fill(true);
  return joined.some((j) => {
    if (!ends(j.word, text, everywhere)) return false;
    const starts = endsOfAny(j.before, text, [true]);
    starts[0] = true;
    const middle = ends(j.word, text, starts);
    if (!middle) return false;
    const after = endsOfAny(j.after, text, middle);
    const n = text.length;
    return middle[n] || after[n] || ((middle[n - 1] || after[n - 1]) && PLURAL.includes(text[n - 1]));
  });
}
const isWholeWord = (word: string) => isAny(whole, word) || isJoined(word);

/** A phrase, with anything but letters and numbers between its words. */
function hasPhrase(folded: string): boolean {
  const text = [...folded];
  const present = new Set(text);
  const solid = text.map(isLetterOrNumber);
  const starts: Places = [...text, ''].map((_, i) => !solid[i - 1]);
  return phrases.some((words) => {
    if (!words.every((w) => couldHold(present, w))) return false;
    let at: Places | null = starts;
    for (const [i, word] of words.entries()) {
      if (i > 0) {
        const next: Places = new Array(text.length + 1).fill(false); // one or more characters of gap
        for (let p = 0; p < text.length; p++) next[p + 1] = !solid[p] && (at![p] || next[p]);
        at = next;
      }
      at = ends(word, text, at!);
      if (!at) return false;
    }
    return at!.some((end, i) => end && !solid[i]);
  });
}

const badWhole = (word: string) => letterCount(word) >= 2 && isWholeWord(unstarred(word));

function badWord(raw: string): boolean {
  if (BLANKED.test(raw)) return true;
  const word = unstarred(raw);
  if (letterCount(word) < (word.includes('*') ? 2 : 1)) return false; // a score, or a row of stars
  const bare = word.replace(/^[^\p{L}@$]+|[^\p{L}$]+$/gu, ''); // slut69, or slut!!
  if (isWholeWord(word) || isWholeWord(bare) || (isAny(disguised, bare) && !/^\p{L}+$/u.test(bare))) return true;
  const text = [...word];
  const present = new Set(text);
  return anywhere.some((w) => couldHold(present, w) && mostIn(w, text, isLetter) >= 2);
}

/** True when `text` holds a word or phrase that public tables refuse. A few surnames are refused in chat only. */
export function isRefused(text: string, kind: 'chat' | 'name' = 'chat'): boolean {
  let folded = fold(text).replace(allowed, ' ');
  if (kind === 'name' && /\p{L}{2,}[^\p{L}]+\p{L}{2,}/u.test(folded)) folded = folded.replace(surnames, ' ');
  if (hasPhrase(folded)) return true;
  const words = folded.match(WORD) ?? [];
  if (words.some(badWord)) return true;
  if (words.some((w, i) => i > 0 && letterCount(words[i - 1]) >= 2 && letterCount(w) >= 2 && isAny(split, words[i - 1] + w))) return true;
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

/** Longer than any phrase, or word said letter by letter, that the list holds. */
const SPAN = 12;
/** Which of these words are refused, as [first, after the last] and in order. Each is as few words as can be. */
export function refusedIn(words: string[]): [number, number][] {
  const holds = (from: number, to: number) => isRefused(words.slice(from, to).join(' '));
  const found: [number, number][] = [];
  for (let at = 0; at < words.length; ) {
    let to = Math.min(at + SPAN, words.length);
    if (!holds(at, to)) {
      if (to === words.length) break;
      at += SPAN / 2;
      continue;
    }
    while (to - at > 1 && holds(at, to - 1)) to--; // now it ends with the first one
    let from = at;
    while (to - from > 1 && holds(from + 1, to)) from++;
    found.push([from, to]);
    at = to;
  }
  return found;
}
