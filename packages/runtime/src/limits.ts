// How fast one visitor may act on the hosted host (boardgamecommons#97). Each action counts by browser, by address and
// by game link. The counts live in the catalogue, because Cloudflare's rate limiting binding fixes its limits in the
// Worker's config, counts per location and does not say when to try again.
import { createHmac, randomBytes } from 'node:crypto';
import type { Catalog } from './catalog.ts';

/** Most calls in one window of `seconds`, which opens at the first call. Offices, schools and mobile carriers share one
 * address, and everyone who starts a game from Home shares its link, so those two are set far above one player's. */
export type RateLimit = { browser: number; address: number; link: number; seconds: number };

const HOUR = 3600;
const DEFAULTS = {
  tables: { browser: 30, address: 100, link: 300, seconds: HOUR },
  joins: { browser: 120, address: 600, link: 2000, seconds: HOUR },
  chat: { browser: 40, address: 400, link: 2000, seconds: 60 },
  reactions: { browser: 40, address: 400, link: 2000, seconds: 60 },
  /** Recordings sent. One with refused words is sent again, up to four times. */
  voice: { browser: 40, address: 400, link: 2000, seconds: 300 },
  reports: { browser: 10, address: 100, link: 300, seconds: 600 },
  blocks: { browser: 60, address: 600, link: 2000, seconds: HOUR },
  feedback: { browser: 30, address: 300, link: 1000, seconds: HOUR },
  /** No game link: `link` counts the whole host. */
  waitlist: { browser: 5, address: 30, link: 200, seconds: 600 },
  recovery: { browser: 20, address: 200, link: 1000, seconds: 900 },
  forgets: { browser: 60, address: 600, link: 2000, seconds: HOUR },
} satisfies Record<string, RateLimit>;
export type RateAction = keyof typeof DEFAULTS;

const TOO_MANY: Record<RateAction, string> = {
  tables: 'Too many tables were started in a short time.',
  joins: 'Too many seats were taken in a short time.',
  chat: 'Too many messages were sent in a short time.',
  reactions: 'Too many reactions were sent in a short time.',
  voice: 'Too many voice notes were sent in a short time.',
  reports: 'Too many reports were sent in a short time.',
  blocks: 'Too many players were blocked in a short time.',
  feedback: 'Too many ratings were sent in a short time.',
  waitlist: 'Too many people joined the waitlist in a short time.',
  recovery: 'Too many seat recovery attempts were made in a short time.',
  forgets: 'Too many requests to forget a player were made in a short time.',
};

const SETTING = 'rate_limits';
const SECRET = 'visitor_secret';
const MAX_SECONDS = 86_400;

export const isRateAction = (a: unknown): a is RateAction => typeof a === 'string' && Object.hasOwn(DEFAULTS, a);

const isRecord = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null && !Array.isArray(v);
const saved = (catalog: Catalog): Partial<Record<RateAction, Partial<RateLimit>>> => JSON.parse(catalog.setting(SETTING) ?? '{}');

/** Every action's limits, with the numbers the host admin has changed. */
export function rateLimits(catalog: Catalog): Record<RateAction, RateLimit> {
  const changed = saved(catalog);
  return Object.fromEntries(Object.entries(DEFAULTS).map(([a, d]) => [a, { ...d, ...changed[a as RateAction] }])) as Record<RateAction, RateLimit>;
}

/** What is wrong with the numbers an admin sent, or null. */
export function rateLimitsProblem(rates: unknown): string | null {
  if (!isRecord(rates)) return 'rates must be an object, such as {"tables": {"browser": 30}}.';
  for (const [action, change] of Object.entries(rates)) {
    if (!isRateAction(action)) return `rates has no "${action}". Use ${Object.keys(DEFAULTS).join(', ')}.`;
    if (!isRecord(change)) return `rates.${action} must be an object, such as {"browser": 30}.`;
    for (const [name, value] of Object.entries(change)) {
      if (!Object.hasOwn(DEFAULTS[action], name)) return `rates.${action} has no "${name}". Use browser, address, link or seconds.`;
      if (!Number.isSafeInteger(value) || (value as number) < 0) return `rates.${action}.${name} must be a whole number, 0 or more.`;
      if (name === 'seconds' && (value === 0 || (value as number) > MAX_SECONDS)) return `rates.${action}.seconds must be from 1 to ${MAX_SECONDS}.`;
    }
  }
  return null;
}

/** Saves numbers `rateLimitsProblem` has passed; the ones not sent stay as they are. */
export function setRateLimits(catalog: Catalog, rates: Partial<Record<RateAction, Partial<RateLimit>>>) {
  const next = saved(catalog);
  for (const [a, change] of Object.entries(rates) as [RateAction, Partial<RateLimit>][]) next[a] = { ...next[a], ...change };
  catalog.setSetting(SETTING, JSON.stringify(next));
}

/** One home or phone holds a whole IPv6 /64, so its addresses count as one. */
function network(address: string): string {
  const mapped = /^::ffff:(\d+\.\d+\.\d+\.\d+)$/i.exec(address);
  if (mapped) return mapped[1];
  if (!address.includes(':')) return address;
  const [head, tail] = address.toLowerCase().split('::');
  const groups = head ? head.split(':') : [];
  if (tail !== undefined) {
    const after = tail ? tail.split(':') : [];
    while (groups.length + after.length < 8) groups.push('0');
    groups.push(...after);
  }
  return groups.slice(0, 4).map((g) => g.replace(/^0+(?=.)/, '')).join(':');
}

/** A keyed hash that means nothing once the day's secret is replaced. The counts made with the old one go with it. */
function hash(catalog: Catalog, value: string, now: number): string {
  const day = new Date(now).toISOString().slice(0, 10);
  let kept: { day: string; secret: string } | null = JSON.parse(catalog.setting(SECRET) ?? 'null');
  if (kept?.day !== day) {
    kept = { day, secret: randomBytes(32).toString('hex') };
    catalog.setSetting(SECRET, JSON.stringify(kept));
    catalog.clearVisits();
  }
  return createHmac('sha256', kept.secret).update(value).digest('hex');
}

/** The only form of an address that is ever stored. Callers with no address share one count. */
export const addressHash = (catalog: Catalog, address: string | null | undefined, now = Date.now()) =>
  hash(catalog, `address:${address ? network(address.trim()) : 'unknown'}`, now);

export type Visitor = {
  /** The id the browser keeps, or the seat it plays. Without one only the address and the link count. */
  browser?: string | null;
  /** From `addressHash`. */
  address: string;
  link?: string | null;
};
export type Refusal = { message: string; retryAfter: number };

const inWords = (seconds: number) => {
  const [n, unit] = seconds < 60 ? [seconds, 'second'] : [Math.ceil(seconds / 60), 'minute'];
  return `${n} ${unit}${n === 1 ? '' : 's'}`;
};

/** Counts one call, or says why not and for how many seconds. A refused call is not counted. */
export function takeTurn(catalog: Catalog, action: RateAction, who: Visitor, now = Date.now()): Refusal | null {
  const { seconds, ...most } = rateLimits(catalog)[action];
  // The browser id is hashed too, so the counts never say which browser was where.
  const browser = who.browser ? hash(catalog, `browser:${who.browser}`, now) : null;
  const counts = [
    ...(browser ? [{ key: `${action}:browser:${browser}`, limit: most.browser }] : []),
    { key: `${action}:address:${who.address}`, limit: most.address },
    { key: `${action}:link:${who.link ?? ''}`, limit: most.link },
  ];
  const wait = catalog.countVisit(counts, seconds * 1000, now);
  if (wait === null) return null;
  const retryAfter = Math.max(1, Math.ceil(wait / 1000));
  return { message: `${TOO_MANY[action]} Please try again in ${inWords(retryAfter)}.`, retryAfter };
}

/** Who a seat's player is: the browser that joined, or the seat when it gave no id. */
export function seatVisitor(catalog: Catalog, tableId: string, seat: string): Pick<Visitor, 'browser' | 'link'> {
  return { browser: catalog.testerAt(tableId, seat) ?? `${tableId}:${seat}`, link: catalog.table(tableId)?.link_token };
}
