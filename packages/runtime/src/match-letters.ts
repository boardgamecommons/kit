// Finds a word in text where each letter may be swapped, starred or stretched (boardgamecommons#98). It reads the text once for
// each word and never goes back, so no message can make it slow. A regular expression can't promise that: a star fits every
// letter, and the ways to share out a row of them grow without end.

/** A word: for each character, a bit for every place in the word that it can fill. */
export interface Shape {
  classes: string[];
  last: number;
  fits: Map<string, number>;
}

/** `classes` holds, for each letter of the word, every character that may stand for it. */
export function shape(classes: string[]): Shape {
  if (classes.length > 31) throw new Error(`"${classes.map((c) => c[0]).join('')}" is too long to match.`);
  const fits = new Map<string, number>();
  classes.forEach((chars, at) => {
    for (const c of chars) fits.set(c, (fits.get(c) ?? 0) | (1 << at));
  });
  return { classes, last: 1 << (classes.length - 1), fits };
}

/** Whether a text with these characters could hold the word at all. Settles most words without reading a long text. */
export const couldHold = (present: Set<string>, word: Shape) => word.classes.every((chars) => [...chars].some((c) => present.has(c)));

/** Places in a text, from before its first character to after its last. */
export type Places = boolean[];

/** Where the word can end if it starts at one of `starts`, or null if nowhere. */
export function ends(word: Shape, text: string[], starts: Places): Places | null {
  let found: Places | null = null;
  let places = 0;
  for (let i = 0; i < text.length; i++) {
    // Each letter reached so far stays where it is (a stretched letter) or moves on to the next.
    places = (places | (places << 1) | (starts[i] ? 1 : 0)) & (word.fits.get(text[i]) ?? 0);
    if (places & word.last) (found ??= new Array(text.length + 1).fill(false))[i + 1] = true;
  }
  return found;
}

/** Whether the word is the whole text, give or take one of `endings` after it. */
export function isWhole(word: Shape, text: string[], endings: string): boolean {
  let places = 0;
  for (let i = 0; i < text.length; i++) {
    if (i === text.length - 1 && places & word.last && endings.includes(text[i])) return true;
    places = (places | (places << 1) | (i === 0 ? 1 : 0)) & (word.fits.get(text[i]) ?? 0);
    if (!places) return false;
  }
  return (places & word.last) !== 0;
}

/** The most characters passing `counts` that one place the word appears can hold; 0 if it does not appear. */
export function mostIn(word: Shape, text: string[], counts: (c: string) => boolean): number {
  let places = 0;
  const appears = text.some((c) => (places = (places | (places << 1) | 1) & (word.fits.get(c) ?? 0)) & word.last);
  if (!appears) return 0; // nearly always, and much the quicker thing to find out
  let most = 0;
  const size = 32 - Math.clz32(word.last);
  let best = new Array<number>(size).fill(-1);
  for (const c of text) {
    const fits = word.fits.get(c) ?? 0;
    const more = counts(c) ? 1 : 0;
    for (let at = size - 1; at >= 0; at--) {
      const before = Math.max(best[at], at === 0 ? 0 : best[at - 1]);
      best[at] = fits & (1 << at) && before >= 0 ? before + more : -1;
    }
    most = Math.max(most, best[size - 1]);
  }
  return most;
}
