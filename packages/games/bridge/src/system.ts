// The one bidding system the bots play, and what every call says in it. It is worked out from the calls alone, so the table can tell a player what a
// bot's bid means, and a bot reads a person's bids as it reads another bot's. Five-card majors, a no trump of 15 to 17, weak twos, a strong two
// clubs, Stayman, takeout doubles and Blackwood. After that everybody adds their points to what their partner has shown.
// Suits are numbers here: clubs 0, diamonds 1, hearts 2, spades 3, and no trumps 4. Seats count from the dealer.
import { STRAINS } from './score.ts';

export type Four = [number, number, number, number];
/** A hand as the system sees it: high-card points, the length of each suit, aces, and the suits it can stop. */
export type Shape = { hcp: number; len: Four; aces: number; stops: readonly boolean[]; tops: Four };
/** What a call says. `count` is how the points are added up: high cards alone, with long suits, or with short suits in support of a suit. */
export type Meaning = {
  call: string;
  lo: number;
  hi: number;
  count: 'hcp' | 'long' | number;
  min: Four;
  max: Four;
  balanced?: boolean;
  /** Said first, for a call that is not simply natural. */
  about?: string;
  /** Partner may not pass it, unless somebody bids over it. */
  forcing?: boolean;
  /** Nobody stops below game after it. */
  toGame?: boolean;
  /** A question partner must answer. */
  asks?: 'majors' | 'aces';
  /** What a hand needs besides. It may not be said, or read in another hand. */
  also?(h: Shape): boolean;
  /** A hand of another kind that makes the same call. */
  or?(h: Shape): boolean;
  /** Read `about`, and not the lengths: the suit named is not the suit held. */
  artificial?: boolean;
};
/** What a seat has shown so far. */
export type Known = { lo: number; hi: number; min: Four; max: Four; bids: string[]; acted: boolean };

const [C, D, H, S, N] = [0, 1, 2, 3, 4];
const SUITS = [C, D, H, S];
const NAME = ['clubs', 'diamonds', 'hearts', 'spades', 'no trumps'];
export const ANY = 37;
const id = (level: number, strain: number) => `${level}-${STRAINS[strain]}`;
const isBid = (call: string) => call[1] === '-';
const levelOf = (call: string) => Number(call[0]);
const strainOf = (call: string) => (STRAINS as readonly string[]).indexOf(call[2]);
const height = (call: string) => levelOf(call) * 5 + strainOf(call);
const isMajor = (s: number) => s === H || s === S;

/** High cards, and one for each card over four in a suit. */
const long = (h: Shape) => h.hcp + h.len.reduce((n, l) => n + Math.max(0, l - 4), 0);
/** High cards, and what short suits are worth when `suit` is trumps. */
const support = (h: Shape, suit: number) => h.hcp + h.len.reduce((n, l, s) => n + (s === suit || l > 2 ? 0 : l === 2 ? (h.len[suit] > 2 ? 1 : 0) : l === 1 ? (h.len[suit] > 3 ? 3 : 2) : h.len[suit] > 3 ? 5 : 3), 0) + Math.max(0, h.len[suit] - 5);
const pointsOf = (h: Shape, m: Pick<Meaning, 'count'>) => (m.count === 'hcp' ? h.hcp : m.count === 'long' ? long(h) : support(h, m.count));
/** No void, no singleton, and at most one doubleton. */
export const isBalanced = (len: Four): boolean => len.every((l) => l > 1) && len.filter((l) => l === 2).length < 2;

/** How far a hand is from what a call says: 0 when it is right. */
export function miss(h: Shape, m: Meaning): number {
  if (m.or?.(h)) return 0;
  // Long and short suits help a hand reach a call. Only high cards make it too good for one.
  let n = Math.max(0, m.lo - pointsOf(h, m)) + Math.max(0, h.hcp - m.hi) * 0.7;
  for (const s of SUITS) n += (Math.max(0, m.min[s] - h.len[s]) + Math.max(0, h.len[s] - m.max[s]) * 0.6) * 3;
  if (m.balanced && !isBalanced(h.len)) n += 2;
  if (m.also && !m.also(h)) n += 2.5;
  return n;
}

const NOTHING = (): Four => [0, 0, 0, 0];
const ALL = (): Four => [13, 13, 13, 13];
const least = (s: number, n: number): Four => SUITS.map((x) => (x === s ? n : 0)) as Four;
type Extra = Partial<Omit<Meaning, 'call' | 'lo' | 'hi'>>;
const say = (call: string, lo: number, hi: number, extra: Extra = {}): Meaning => ({ call, lo, hi, count: 'hcp', min: NOTHING(), max: ALL(), ...extra });

/** The auction as one seat hears it, just before its call. */
type Heard = {
  calls: readonly string[];
  me: Known;
  mate: Known;
  rivals: [Known, Known];
  /** The bid to beat, whose it is, and whether it is doubled. */
  top: string | null;
  ours: boolean;
  doubled: number;
  /** Which seat opened, counted from this one: 0 this seat, 2 its partner. -1 when nobody has. */
  opener: number;
  /** What partner said last, and whether the player between has passed since. */
  last: Meaning | null;
  quiet: boolean;
  /** The bid this pair must not stop below. */
  toGame: boolean;
  /** The aces partner has shown, once asked. */
  aces: number | null;
};

const BALANCED: Extra = { balanced: true, min: [2, 2, 2, 2], max: [6, 6, 5, 5] };
/** Points for a game in a major or without trumps, in a minor, and for a slam of each size. */
const GAME = 25;
const MINOR = 28;
const SLAM = 33;
const GRAND = 37;

/** The lowest level this strain can be bid at. 8 when it can't be any more. */
const cheapest = (a: Heard, strain: number) => (a.top === null ? 1 : levelOf(a.top) + (strain > strainOf(a.top) ? 0 : 1));
const theirSuits = (a: Heard) => SUITS.filter((s) => a.rivals.some((r) => r.bids.some((b) => strainOf(b) === s && r.min[s] > 2)));
const stopped = (a: Heard) => {
  // Partner's no trump has already promised one.
  if (a.mate.bids.some((b) => strainOf(b) === N)) return undefined;
  const suits = theirSuits(a);
  return suits.length ? (h: Shape) => suits.every((s) => h.stops[s]) : undefined;
};

function opening(a: Heard): Meaning[] {
  const fourth = a.calls.length === 3;
  const longest = (s: number) => (h: Shape) => {
    if (s === S) return h.len[S] >= h.len[H];
    if (s === H) return h.len[H] > h.len[S];
    return s === D ? h.len[D] > h.len[C] || (h.len[D] === h.len[C] && h.len[D] > 3) : h.len[C] > h.len[D] || (h.len[C] === h.len[D] && h.len[C] < 4);
  };
  const out = [
    say('2-C', 22, ANY, { about: 'Strong, whatever the clubs', artificial: true, forcing: true, toGame: true }),
    say('2-N', 20, 21, BALANCED),
    say('1-N', 15, 17, { balanced: true, min: [2, 2, 2, 2], max: [5, 5, 4, 4] }),
    say('1-S', 12, 21, { count: 'long', min: least(S, 5), also: (h) => longest(S)(h) && h.hcp > 9 }),
    say('1-H', 12, 21, { count: 'long', min: least(H, 5), also: (h) => longest(H)(h) && h.hcp > 9 }),
    say('1-D', 12, 21, { count: 'long', min: least(D, 3), max: [13, 13, 4, 4], also: (h) => longest(D)(h) && h.hcp > 9 }),
    say('1-C', 12, 21, { count: 'long', min: least(C, 3), max: [13, 13, 4, 4], also: (h) => longest(C)(h) && h.hcp > 9 }),
  ];
  if (!fourth) {
    for (const s of [S, H, D, C]) out.push(say(id(4, s), 5, 10, { about: 'Weak', min: least(s, 8) }));
    for (const s of [S, H, D, C]) out.push(say(id(3, s), 5, 10, { about: 'Weak', min: least(s, 7), also: (h) => h.tops[s] > 1 }));
    for (const s of [S, H, D]) out.push(say(id(2, s), 6, 10, { about: 'Weak', min: least(s, 6), max: SUITS.map((x) => (x === s ? 6 : isMajor(x) ? 3 : 13)) as Four, also: (h) => h.tops[s] > 1 }));
  }
  out.push(say('pass', 0, 12, { about: 'Not enough to open' }));
  return out;
}

/** Answers to a no trump that showed `lo` to `hi` points: Stayman, a suit, or more no trumps. */
function overNoTrump(a: Heard): Meaning[] {
  const { lo, hi } = a.mate;
  const at = levelOf(a.mate.bids.at(-1)!);
  const need = GAME - lo;
  const free = a.quiet || !a.ours;
  const out: Meaning[] = [];
  out.push(say('6-N', SLAM - lo, GRAND - lo - 1, { min: [2, 2, 2, 2], about: 'To play' }));
  if (free) for (const s of [H, S]) out.push(say(id(4, s), need, SLAM - hi - 1 + 1, { count: 'long', min: least(s, 6), about: 'To play' }));
  if (free) for (const s of [S, H]) out.push(say(id(3, s), need, ANY, { min: least(s, 5), forcing: true, toGame: true }));
  if (free) out.push(say(id(at + 1, C), at === 1 ? need - 2 : need, ANY, { about: 'Stayman: asks for four cards in a major', artificial: true, asks: 'majors', forcing: true, also: (h) => h.len[H] === 4 || h.len[S] === 4 }));
  out.push(say('4-N', SLAM - hi, SLAM - lo - 1, { about: 'Asks for a slam with the most you may hold', balanced: true, min: [2, 2, 2, 2] }));
  out.push(say('3-N', need, SLAM - lo - 1, { about: 'To play', also: stopped(a) }));
  if (at === 1) {
    out.push(say('2-N', need - 2, need - 1, { about: 'Asks for game with 17', also: stopped(a) }));
    for (const s of [S, H, D]) out.push(say(id(2, s), 0, need - 3, { min: least(s, 5), about: 'To play' }));
  }
  if (!a.quiet && !a.ours && a.top && levelOf(a.top) > 1) out.push(say('double', need - 1, ANY, { about: 'To beat them' }));
  out.push(say('pass', 0, Math.max(0, need - 1)));
  return out;
}

/** The first answer to partner's opening of one of a suit. */
function overOne(a: Heard): Meaning[] {
  const s = strainOf(a.mate.bids[0]);
  const out: Meaning[] = [];
  const crowded = !a.quiet;
  const theirs = theirSuits(a);
  const nt = { min: [2, 2, 2, 2] as Four, also: stopped(a) };
  if (isMajor(s)) {
    const raise = { count: s, min: least(s, 3) };
    if (cheapest(a, s) <= 4) out.push(say(id(4, s), 13, 15, raise));
    if (cheapest(a, s) <= 3) out.push(say(id(3, s), 10, 12, raise));
    out.push(say(id(2, s), 6, 9, raise));
  }
  // A long minor comes first with a hand strong enough to bid twice.
  const minor = (h: Shape) => h.len[C] + h.len[D] > 8 && Math.max(h.len[C], h.len[D]) > Math.max(h.len[H], h.len[S]) && long(h) > 12;
  if (s === C && cheapest(a, D) === 1) out.push(say('1-D', 6, ANY, { count: 'long', min: least(D, 4), forcing: true, also: (h) => minor(h) || (h.len[H] < 4 && h.len[S] < 4) }));
  for (const x of isMajor(s) ? [S] : [H, S]) {
    if (x === s || cheapest(a, x) !== 1) continue;
    // The longer major first, and the lower of two with four cards.
    const first = (h: Shape) => isMajor(s) || (x === H ? h.len[H] > h.len[S] || (h.len[H] === h.len[S] && h.len[H] === 4) || h.len[S] < 4 : h.len[S] > h.len[H] || (h.len[S] === h.len[H] && h.len[S] > 4) || h.len[H] < 4);
    out.push(say(id(1, x), 6, ANY, { count: 'long', min: least(x, crowded ? 5 : 4), forcing: true, also: (h) => first(h) && !minor(h) }));
  }
  // With four cards in a major they didn't bid, and no room to show five.
  const missing = [H, S].filter((x) => x !== s && !theirs.includes(x));
  if (a.top?.endsWith('N') && !a.ours) out.push(say('double', 10, ANY, { about: 'To beat them' }));
  else if (crowded && missing.length && !a.ours) out.push(say('double', cheapest(a, S) > 2 ? 9 : 6, ANY, { count: 'long', min: missing.length === 1 ? least(missing[0], 4) : NOTHING(), about: `For the suits nobody has bid${missing.length === 1 ? '' : ', with 4 hearts or 4 spades'}`, forcing: true, also: (h) => missing.some((x) => h.len[x] > 3) && h.len[s] < (isMajor(s) ? 3 : 13) }));
  for (const x of [C, D, H, S]) {
    if (x === s || theirs.includes(x) || cheapest(a, x) !== 2) continue;
    if (x === D && s === C) continue;
    const best = (h: Shape) => SUITS.every((y) => y === s || y === x || h.len[y] < h.len[x] || (h.len[y] === h.len[x] && y > x));
    out.push(say(id(2, x), 10, ANY, { count: 'long', min: least(x, x === H || crowded ? 5 : 4), forcing: true, also: (h) => best(h) && (isMajor(s) || minor(h) || (h.len[H] < 4 && h.len[S] < 4)) && (h.len[x] > 4 || h.hcp > 12 || !isBalanced(h.len)) }));
  }
  out.push(say('3-N', 13, 16, { ...nt, about: 'To play' }));
  out.push(say('2-N', 11, 12, nt));
  if (!isMajor(s)) {
    const raise = { count: s, min: least(s, s === C ? 5 : 4), max: SUITS.map((x) => (isMajor(x) && !crowded ? 3 : 13)) as Four };
    out.push(say(id(3, s), 10, 12, raise), say(id(2, s), 6, 9, raise));
  }
  out.push(say('1-N', 6, 10, crowded ? nt : {}));
  out.push(say('pass', 0, crowded ? 9 : 5));
  return out;
}

/** Answers to a weak bid of a long suit. */
function overWeak(a: Heard): Meaning[] {
  const s = strainOf(a.mate.bids[0]);
  const level = levelOf(a.mate.bids[0]);
  const long7 = a.mate.min[s];
  const out: Meaning[] = [];
  if (level < 4) {
    if (isMajor(s)) out.push(say(id(4, s), 14, 20, { count: s, min: least(s, Math.max(2, 9 - long7)), about: 'To play' }));
    out.push(say('3-N', 16, 21, { min: [2, 2, 2, 2], about: 'To play', also: (h) => h.stops.every((x, i) => x || i === s) }));
    for (const x of [S, H]) if (x !== s && cheapest(a, x) <= 3) out.push(say(id(cheapest(a, x), x), 15, ANY, { min: least(x, 5), forcing: true }));
    if (cheapest(a, s) === 3 && level === 2) out.push(say(id(3, s), 0, 13, { min: least(s, 3), about: 'Keeps them out' }));
    if (isMajor(s) && level === 3) out.push(say(id(4, s), 0, 13, { min: least(s, 3), about: 'Keeps them out' }));
  }
  out.push(say('pass', 0, ANY));
  return out;
}

/** Answers to two clubs: two diamonds waits. */
function overStrong(a: Heard): Meaning[] {
  const out: Meaning[] = [];
  for (const s of [S, H, D, C]) out.push(say(id(cheapest(a, s) + (s === D ? 1 : 0), s), 8, ANY, { min: least(s, 5), forcing: true, toGame: true }));
  out.push(say('2-N', 8, ANY, { balanced: true, forcing: true, toGame: true }));
  out.push(say('2-D', 0, 7, { about: 'Waits, whatever the diamonds', artificial: true, forcing: true }));
  if (!a.quiet) out.push(say('pass', 0, 7));
  return out;
}

/** A first bid after the others have opened. */
function overcall(a: Heard): Meaning[] {
  const out: Meaning[] = [];
  const top = a.top!;
  const [level, strain] = [levelOf(top), strainOf(top)];
  const suits = theirSuits(a);
  // In the last seat somebody must not let them play too cheaply, so three points less will do.
  const last = a.calls.at(-1) === 'pass' && a.calls.at(-2) === 'pass';
  const less = last && level < 3 ? 3 : 0;
  if (strain === N || !suits.length) {
    if (level === 1 && strain === N) out.push(say('double', 15, ANY, { about: 'To beat them' }));
    for (const s of [S, H, D, C]) if (cheapest(a, s) <= 2) out.push(say(id(cheapest(a, s), s), 10 - less, 15, { min: least(s, level === 1 ? 5 : 6), also: (h) => h.tops[s] > 1 }));
    out.push(say('pass', 0, 14));
    return out;
  }
  const nt = cheapest(a, N);
  if (nt < 4) out.push(nt === 3 ? say('3-N', 16, 21, { min: [2, 2, 2, 2], about: 'To play', also: stopped(a) }) : say(id(nt, N), 15 - less, 18 - less, { balanced: true, min: [2, 2, 2, 2], also: stopped(a) }));
  const others = SUITS.filter((s) => !suits.includes(s));
  const three = SUITS.map((s) => (suits.includes(s) ? 0 : 3)) as Four;
  const jump = level === 1 ? 2 : 0;
  for (const s of [S, H, D, C]) {
    const at = cheapest(a, s);
    if (suits.includes(s) || at > 4) continue;
    const [lo, hi] = at === 1 ? [8 - less, 16] : at === 2 ? [10 - less, 16] : at === 3 ? [13, 18] : [15, 20];
    out.push(say(id(at, s), lo, hi, { count: 'long', min: least(s, at > 2 ? 6 : 5), also: (h) => others.every((x) => h.len[x] <= h.len[s]) && h.tops[s] > (at === 1 ? 0 : 1) }));
    if (jump && at === 1 && isMajor(s)) out.push(say(id(2, s), 5, 9, { about: 'Weak', min: least(s, 6), also: (h) => h.tops[s] > 1 }));
  }
  if (level < 5) out.push(say('double', 12 + (level > 2 ? 2 : 0) - less, ANY, { about: `For the other suits, or any hand of 17 or more`, min: three, max: ALL(), forcing: true, also: (h) => suits.every((s) => h.len[s] < 4), or: (h) => h.hcp > 16 }));
  out.push(say('pass', 0, 15));
  return out;
}

/** Answers to partner's double for takeout. */
function overDouble(a: Heard): Meaning[] {
  const out: Meaning[] = [];
  const suits = theirSuits(a);
  const free = (at: number) => (a.quiet ? 0 : at < 3 ? 6 : at === 3 ? 9 : 12);
  const best = (s: number) => (h: Shape) => SUITS.every((x) => x === s || suits.includes(x) || h.len[x] < h.len[s] || (h.len[x] === h.len[s] && (isMajor(s) || !isMajor(x)) && (x < s || !isMajor(x))) || (isMajor(s) && !isMajor(x) && h.len[s] > 3));
  for (const s of [S, H]) if (!suits.includes(s)) out.push(say(id(4, s), 12, ANY, { count: s, min: least(s, 4), also: best(s) }));
  const nt = cheapest(a, N);
  out.push(say('3-N', 13, ANY, { about: 'To play', also: stopped(a) }));
  for (const s of [S, H, D, C]) {
    const at = cheapest(a, s);
    if (suits.includes(s)) continue;
    if (at < 3) out.push(say(id(at + 1, s), 9, 11, { count: s, min: least(s, 4), also: best(s) }));
  }
  if (nt < 3) out.push(say(id(nt, N), nt === 1 ? 6 : 10, nt === 1 ? 10 : 12, { max: [13, 13, 3, 3], also: stopped(a) }));
  for (const s of [S, H, D, C]) {
    const at = cheapest(a, s);
    if (!suits.includes(s) && at < 5) out.push(say(id(at, s), free(at), at < 3 ? 8 : Math.max(11, free(at) + 3), { count: s, min: least(s, !a.quiet && at > 2 ? 5 : isMajor(s) ? 4 : 3), also: best(s) }));
  }
  const s = a.top === null ? null : strainOf(a.top);
  if (a.quiet) out.push(say('pass', 8, ANY, { about: 'To beat them', min: s === null || s === N ? NOTHING() : least(s, 5), also: (h) => s !== null && s !== N && h.tops[s] > 2 }));
  else out.push(say('pass', 0, 8));
  return out;
}

const ACES = ['no ace, or all four', '1 ace', '2 aces', '3 aces'];
function answer(a: Heard, asked: 'majors' | 'aces'): Meaning[] {
  const { lo, hi } = a.me;
  if (asked === 'aces') return ACES.map((about, n) => say(id(5, n), lo, hi, { about: `Shows ${about}`, artificial: true, forcing: true, also: (h) => h.aces % 4 === n }));
  const at = levelOf(a.mate.bids.at(-1)!);
  return [
    say(id(at, H), lo, hi, { min: least(H, 4) }),
    say(id(at, S), lo, hi, { min: least(S, 4), max: [13, 13, 3, 13] }),
    say(id(at, D), lo, hi, { about: 'No four cards in a major', artificial: true, max: [13, 13, 3, 3] }),
  ];
}

/** Every bid after the first ones: a player adds their own points to those partner has shown. */
function later(a: Heard): Meaning[] {
  const { me, mate } = a;
  const out: Meaning[] = [];
  const add = (m: Meaning) => {
    // Nobody shows more than they have already said they hold.
    if (m.lo <= m.hi && m.lo <= me.hi + (typeof m.count === 'number' ? 6 : m.count === 'long' ? 3 : 0)) out.push({ ...m, lo: Math.max(m.lo, Math.min(me.lo, m.hi)), hi: Math.min(m.hi, Math.max(me.hi, m.lo)) });
  };
  const need = GAME - mate.lo;
  const theirs = theirSuits(a);
  const shut = a.top !== null && !a.ours;
  const stops = stopped(a);
  const level = a.top ? levelOf(a.top) : 0;
  const gameOn = a.ours && a.top !== null && (level > 4 || (level === 4 && isMajor(strainOf(a.top))) || a.top === '3-N');

  if (a.aces !== null) {
    // The answer to Blackwood. The suit is the one the pair has most of.
    const s = agreed(a);
    const all = (h: Shape) => h.aces + a.aces! + (a.aces === 0 && h.aces === 0 ? 4 : 0);
    if (s >= 0) {
      add(say(id(7, s), GRAND - mate.lo, ANY, { count: s, about: 'To play', also: (h) => all(h) === 4 }));
      add(say(id(6, s), 0, ANY, { count: s, about: 'To play', also: (h) => all(h) > 2 }));
      if (strainOf(a.top!) !== s || !a.ours) add(say(id(5, s), 0, ANY, { count: s, about: 'Two aces are missing' }));
      add(say('pass', 0, ANY));
      if (!legal(a, id(5, s))) add(say(id(6, s), 0, ANY, { count: s, about: 'To play' }));
      return out;
    }
  }

  // Where the pair may have eight trumps between them, majors first.
  const fits = [S, H, D, C]
    .filter((s) => !theirs.includes(s) && mate.min[s] > 2 && 8 - mate.min[s] <= me.max[s])
    .map((s) => ({ s, cards: Math.max(2, 8 - mate.min[s]), agreed: me.min[s] + mate.min[s] > 7 }))
    .sort((x, y) => Number(isMajor(y.s)) - Number(isMajor(x.s)) || Number(y.agreed) - Number(x.agreed) || mate.min[y.s] - mate.min[x.s]);
  for (const { s, cards, agreed: known } of fits) {
    const held = { count: s, min: least(s, cards) };
    if (!gameOn || level < 5) add(say('4-N', SLAM - mate.lo, ANY, { ...held, about: 'Blackwood: asks for aces', artificial: true, asks: 'aces', forcing: true }));
    const fit = isMajor(s) ? GAME : MINOR;
    const game = isMajor(s) ? 4 : 5;
    if (gameOn && strainOf(a.top!) === s) continue;
    // A minor is left for no trumps when both can be made.
    if (isMajor(s) && !(gameOn && level > 3 && isMajor(strainOf(a.top!)))) add(say(id(4, s), fit - mate.lo, SLAM - mate.lo - 1, held));
    if (!isMajor(s) && !gameOn) add(say(id(5, s), fit - mate.lo, SLAM - mate.lo - 1, { ...held, also: (h) => !isBalanced(h.len) || theirs.some((x) => !h.stops[x]) }));
    const at = cheapest(a, s);
    if (gameOn || at >= game) continue;
    const already = known && a.ours && strainOf(a.top!) === s;
    if (at <= 3) {
      const invite = mate.hi - mate.lo > 1 && mate.hi < 20 ? fit - mate.lo - 3 : fit;
      if (at < 3 || already) add(say(id(3, s), invite, fit - mate.lo - 1, held));
      else add(say(id(3, s), Math.max(invite, 0), fit - mate.lo - 1, held));
    }
    if (!already && at < 3) add(say(id(at, s), Math.max(me.acted ? 0 : 6, 0), fit - mate.lo - 4, held));
    // Nine trumps are worth the three level against them, and ten the four level.
    if (shut && at < 5) add(say(id(at, s), 17 - mate.lo, fit - mate.lo - 1, { count: s, min: least(s, Math.max(cards, at + 6 - mate.min[s])) }));
  }

  if (!gameOn) {
    // A long major of one's own.
    for (const s of [S, H]) {
      if (theirs.includes(s) || me.max[s] < 6 || mate.max[s] < 2) continue;
      add(say(id(4, s), need, SLAM - mate.lo - 1, { count: 'long', min: least(s, mate.min[s] > 0 ? 6 : 7) }));
    }
    // A second suit, on the way to the right game.
    for (const s of [H, S, D, C]) {
      if (theirs.includes(s) || me.bids.some((b) => strainOf(b) === s) || me.min[s] > 3 || me.max[s] < 4) continue;
      const at = cheapest(a, s);
      if (at > 3 || !me.bids.length || !a.quiet) continue;
      const first = strainOf(me.bids[0]);
      if (first === N) continue;
      const opened = a.opener === 0;
      const reverse = at > 1 && s > first;
      // Partner's double asked for one of these.
      if (a.last?.call === 'double' && a.last.forcing) {
        add(say(id(at, s), 0, at < 3 ? 16 : 18, { count: 'long', min: least(s, 4) }));
        continue;
      }
      const lo = opened ? (reverse ? 16 : at > 2 ? 15 : 12) : at > 2 || reverse ? need : need - 3;
      add(say(id(at, s), lo, opened && !reverse ? 18 : ANY, { count: 'long', min: least(s, 4), forcing: !opened || reverse, also: (h) => h.len[s] <= h.len[first] || h.len[first] > 4 }));
      if (opened && !reverse && at < 3) add(say(id(at + 1, s), 19, ANY, { count: 'long', min: least(s, 4), forcing: true, toGame: true }));
    }
    const flat = { min: SUITS.map((s) => (me.min[s] > 4 ? me.min[s] : 1)) as Four, also: stops };
    add(say('6-N', SLAM - mate.lo, ANY, { ...flat, balanced: true, about: 'To play' }));
    add(say('3-N', need, SLAM - mate.lo - 1, { ...flat, about: 'To play' }));
    if (mate.hi > mate.lo + 1 && mate.hi < 21) add(say('2-N', need - 3, need - 1, flat));
    for (const s of [S, H, D, C]) {
      if (theirs.includes(s) || me.min[s] < 4 || me.max[s] < 6) continue;
      const at = cheapest(a, s);
      const held = { count: 'long' as const, min: least(s, Math.max(6, me.min[s] + (me.min[s] > 5 ? 1 : 0))) };
      if (at < 3) add(say(id(3, s), need - 3, need - 1, held));
      if (at < 3 && a.top !== id(at, s)) add(say(id(at, s), 0, need - 4, held));
    }
    if (cheapest(a, N) === 1) add(say('1-N', 0, need - 4, flat));
    // Back to the suit partner likes best.
    for (const { s } of fits) if (mate.min[s] > 3 && cheapest(a, s) < 3 && !(a.ours && strainOf(a.top!) === s)) add(say(id(cheapest(a, s), s), 0, need - 4, { min: least(s, 2) }));
    for (const s of [S, H, D, C]) {
      const at = cheapest(a, s);
      if (theirs.includes(s) || me.bids.length || at > 2) continue;
      add(say(id(at, s), 8, 15, { count: 'long', min: least(s, 5) }));
    }
  }
  if (shut && a.doubled === 1 && a.top) {
    const s = strainOf(a.top);
    const mine = Math.max(8, (level > 3 ? 23 : 25) - mate.lo);
    if (s === N || level > 3) add(say('double', mine, ANY, { about: 'To beat them', min: s === N || level > 4 ? NOTHING() : least(s, 2) }));
    else if (mate.lo > 5 || me.lo > 11) add(say('double', Math.max(8, 23 - mate.lo), ANY, { about: 'More points, and no better bid', max: SUITS.map((x) => (x === s ? 3 : 13)) as Four, forcing: true }));
  }
  out.push(say('pass', me.lo, me.hi));
  return out;
}
/** The suit a pair has most of. -1 when it has shown none. */
function agreed(a: Heard): number {
  const sum = (s: number) => a.me.min[s] + a.mate.min[s] + (isMajor(s) ? 0.5 : 0);
  const best = [S, H, D, C].reduce((x, s) => (sum(s) > sum(x) ? s : x));
  return sum(best) >= 7 ? best : -1;
}

const legal = (a: Heard, call: string): boolean => {
  if (call === 'pass') return true;
  if (call === 'double') return a.top !== null && !a.ours && a.doubled === 1;
  return isBid(call) && levelOf(call) < 8 && levelOf(call) > 0 && (a.top === null || height(call) > height(a.top));
};

const fresh = (): Known => ({ lo: 0, hi: ANY, min: NOTHING(), max: ALL(), bids: [], acted: false });
type Seat = { known: Known; last: Meaning | null };

function hear(calls: readonly string[], seats: Seat[], toGame: boolean[]): Heard {
  const i = calls.length;
  const seat = (k: number) => seats[(i + k) % 4];
  const at = calls.findLastIndex(isBid);
  const first = calls.findIndex(isBid);
  const since = at < 0 ? [] : calls.slice(at + 1);
  const mate = seat(2);
  return {
    calls, me: seat(0).known, mate: mate.known, rivals: [seat(1).known, seat(3).known],
    top: at < 0 ? null : calls[at], ours: at >= 0 && (i - at) % 2 === 0, doubled: since.includes('redouble') ? 4 : since.includes('double') ? 2 : 1,
    opener: first < 0 ? -1 : (first - i + calls.length * 4) % 4, last: mate.last, quiet: calls.at(-1) === 'pass', toGame: toGame[i % 2],
    aces: seat(0).last?.asks === 'aces' && mate.last?.about?.startsWith('Shows') ? strainOf(mate.last.call) : null,
  };
}

/** What a seat may say, the first that fits its hand being the one to choose. Every call is there once. */
function choices(a: Heard): Meaning[] {
  const answers = a.last?.asks && a.quiet ? answer(a, a.last.asks) : null;
  const opened = a.opener === 2 ? a.mate.bids[0] : '';
  const theyOpened = a.opener === 1 || a.opener === 3;
  const firstBid = a.mate.bids.length === 1 && !a.me.acted;
  const list =
    a.opener < 0 ? opening(a)
    : answers ? [...answers, ...later(a)]
    : a.last && firstBid && a.last.call === '2-C' && a.last.artificial ? overStrong(a)
    : a.opener === 0 && a.me.bids[0] === '2-C' && a.me.bids.length === 1 && a.me.lo > 21 && a.quiet ? rebidStrong(a)
    : a.last && firstBid && strainOf(a.mate.bids[0]) === N && a.last.balanced ? overNoTrump(a)
    : opened && firstBid && levelOf(opened) > 1 ? overWeak(a)
    : opened && firstBid && !a.me.bids.length ? overOne(a)
    : theyOpened && !a.me.acted && !a.mate.acted ? overcall(a)
    : theyOpened && !a.me.acted && a.last?.call === 'double' && a.last.about?.startsWith('For') && !a.mate.bids.length ? overDouble(a)
    : later(a);
  const seen = new Set<string>();
  const forced = mustBid(a);
  return list.filter((m) => legal(a, m.call) && !(forced && m.call === 'pass' && !m.about) && !seen.has(m.call) && seen.add(m.call));
}

/** Opener's second bid after two clubs. */
function rebidStrong(a: Heard): Meaning[] {
  const out: Meaning[] = [say(id(cheapest(a, N), N), 22, 24, { ...BALANCED }), say('3-N', 25, 27, { ...BALANCED })];
  for (const s of [S, H, D, C]) out.push(say(id(cheapest(a, s), s), 22, ANY, { min: least(s, 5), forcing: true, toGame: true, also: (h) => SUITS.every((x) => h.len[x] <= h.len[s]) }));
  return out;
}

const isGame = (bid: string) => height(bid) >= height('3-N') && (strainOf(bid) === N || levelOf(bid) > 4 || (levelOf(bid) === 4 && isMajor(strainOf(bid))));
/** True when this seat may not pass: partner's bid asks for another, or the pair is not in the game it promised. */
const mustBid = (a: Heard): boolean => {
  if (!a.quiet) return false;
  if (a.last?.forcing && (a.last.call !== 'double' || a.top !== null)) return true;
  return a.toGame && a.top !== null && a.ours && !isGame(a.top);
};

/** What a call says when the system has no use for it: length in the suit, and nothing about points. */
function natural(a: Heard, call: string): Meaning {
  if (call === 'pass') return say(call, 0, a.me.hi);
  if (call === 'double') return say(call, Math.min(10, a.me.hi), ANY, { about: 'To beat them' });
  if (call === 'redouble') return say(call, Math.min(10, a.me.hi), ANY, { about: 'Expects to make it' });
  const s = strainOf(call);
  const lo = Math.min(a.me.hi, Math.max(0, (levelOf(call) + 6) * 2.5 - 3 - a.mate.lo - (s === N ? 0 : 3)));
  return say(call, Math.round(lo), ANY, { min: s === N ? NOTHING() : least(s, Math.min(6, Math.max(4, a.me.min[s]))) });
}

/** Takes a call into what its seat has shown. Where it says the opposite of something earlier, the later call is believed. */
function learn(k: Known, m: Meaning): Known {
  const [lo, hi] = [Math.max(k.lo, m.lo), Math.min(k.hi, m.hi)];
  const min = k.min.map((n, s) => Math.max(n, m.min[s])) as Four;
  const rest = min.reduce((a, b) => a + b);
  const max = k.max.map((n, s) => Math.max(min[s], Math.min(n, m.max[s], 13 - (rest - min[s])))) as Four;
  return { ...(lo <= hi ? { lo, hi } : { lo: m.lo, hi: m.hi }), min, max, bids: isBid(m.call) ? [...k.bids, m.call] : k.bids, acted: k.acted || m.call !== 'pass' };
}

/** The whole auction, call by call from the dealer: what each said, what each seat has shown since, and what the next may say. */
export function listen(calls: readonly string[]): { said: Meaning[]; known: Known[]; next: Meaning[] } {
  const seats: Seat[] = [0, 1, 2, 3].map(() => ({ known: fresh(), last: null }));
  const toGame = [false, false];
  const said: Meaning[] = [];
  for (let i = 0; ; i++) {
    const a = hear(calls.slice(0, i), seats, toGame);
    const next = choices(a);
    if (i === calls.length) return { said, known: seats.map((s) => s.known), next };
    const m = next.find((x) => x.call === calls[i]) ?? natural(a, calls[i]);
    said.push(m);
    const s = seats[i % 4];
    seats[i % 4] = { known: learn(s.known, m), last: m };
    if (m.toGame) toGame[i % 2] = true;
  }
}

/** The call this hand makes. */
export function choose(calls: readonly string[], h: Shape, wrong = 0): string {
  const { next } = listen(calls);
  const hand = wrong ? { ...h, hcp: Math.max(0, h.hcp + wrong) } : h;
  const right = next.find((m) => miss(hand, m) === 0);
  if (right) return right.call;
  // Nothing fits, so the call that says the least that isn't so. Where partner is waiting, pass isn't among them.
  return next.reduce((best, m) => (miss(hand, m) < miss(hand, best) ? m : best), next[0])?.call ?? 'pass';
}

const range = (lo: number, hi: number) => (lo <= 0 ? (hi >= 25 ? '' : `Up to ${hi} points`) : hi >= 25 ? `${lo} or more points` : lo === hi ? `${lo} points` : `${lo} to ${hi} points`);
/** What a call says, in a short line: `15 to 17 points, balanced`. */
export function words(m: Meaning): string {
  const suits = m.artificial ? [] : SUITS.filter((s) => m.min[s] > 2).map((s) => `${m.min[s]} or more ${NAME[s]}`);
  // A double for the other suits has named them already.
  const parts = [m.about ?? '', range(m.lo, m.hi), ...(m.balanced ? ['balanced'] : suits.length > 2 ? [] : suits)].filter(Boolean);
  const line = parts.map((p, i) => (i ? p[0].toLowerCase() + p.slice(1) : p)).join(', ');
  return line || (m.call === 'pass' ? 'Nothing more to say' : 'Natural');
}
