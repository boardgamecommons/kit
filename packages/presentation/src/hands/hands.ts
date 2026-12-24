// The other players' hands over the table: what each is doing now, and where. No drawing and no clock of its own, so node can test it.
import { RAISE_MS, type SeatId } from '@boardgamecommons/core';
import { RAP_MS } from '../pulses.ts';
import { spotOf, type HandShown, type XY, type Touch, type TouchTable } from './touch.ts';

export type HandPose = 'point' | 'fist' | 'open';
export interface ShownHand {
  seat: SeatId;
  pose: HandPose;
  x: number;
  y: number;
  /** 0 on the table, 1 lifted a hand's height above it. */
  lift: number;
  /** Degrees the hand rocks. */
  rock: number;
  alpha: number;
}
export interface Ripple {
  seat: SeatId;
  x: number;
  y: number;
  /** How far through it is, 0 to 1. */
  age: number;
}

/** A pointing hand is repeated this often while it keeps still, and forgotten when it has not been for `LOST_MS`. */
export const KEEP_MS = 1000;
export const LOST_MS = 2600;
export const KNOCK_MS = RAP_MS * 2;
export const WAVE_MS = 1500;
export const FIVE_MS = 1100;
export const NUDGE_MS = 1300;
/** Two hands meet this far into a high five. */
const MEET = 0.35;
/** A hand is most of the way to its next place by the time it hears of another. */
const GLIDE_MS = 80;
const RIPPLE_MS = 700;
const FADE_MS = 180;
/** One player's knocks and waves closer together than this are one. The room has its own limits; this keeps a screen calm whatever arrives. */
const APART_MS = 400;
/** With motion off a hand never slides: it lets go of one place and appears at the next, at most this often. */
const STILL_MS = 500;

interface Hand {
  at: Touch | null;
  since: number;
  heard: number;
  left: number;
  /** Where it is drawn, as a place on this screen. */
  spot: XY | null;
  settled: number;
  knock: number;
  wave: number;
  /** A hand held up for a high five, one meeting another, or one tapping beside the player whose turn it is. */
  act: { t: 'raise' | 'five' | 'nudge'; born: number; to?: SeatId } | null;
}

const ACT_MS = { raise: RAISE_MS, five: FIVE_MS, nudge: NUDGE_MS };
const towards = (from: XY, to: XY, k: number): XY => ({ x: from.x + (to.x - from.x) * k, y: from.y + (to.y - from.y) * k });

const clamp = (n: number) => Math.max(0, Math.min(1, n));

export class Hands {
  private hands = new Map<SeatId, Hand>();
  private ripples: { seat: SeatId; at: Touch; born: number }[] = [];
  private hidden: ReadonlySet<SeatId> = new Set();
  private last = 0;

  /** Players this screen has muted or blocked. What they were doing goes at once. */
  hide(seats: ReadonlySet<SeatId>): void {
    this.hidden = seats;
    for (const s of seats) this.hands.delete(s);
    this.ripples = this.ripples.filter((r) => !seats.has(r.seat));
  }

  private of(seat: SeatId, now: number): Hand {
    let h = this.hands.get(seat);
    if (!h) this.hands.set(seat, (h = { at: null, since: now, heard: now, left: -Infinity, spot: null, settled: -Infinity, knock: -Infinity, wave: -Infinity, act: null }));
    return h;
  }

  /** Takes in what a player did. False when it is not shown: from a hidden player, or right after the same thing. */
  hear(seat: SeatId, m: Exclude<HandShown, { t: 'shake' }>, now: number): boolean {
    if (m.t === 'five' && (this.hidden.has(seat) || this.hidden.has(m.with))) {
      // The one this screen shows has had their high five, so their hand comes down.
      for (const s of [seat, m.with]) if (this.hands.get(s)?.act?.t === 'raise') this.hands.get(s)!.act = null;
      return false;
    }
    if (this.hidden.has(seat)) return false;
    const h = this.of(seat, now);
    if (m.t === 'raise') h.act = { t: 'raise', born: now };
    else if (m.t === 'nudge') h.act = { t: 'nudge', born: now, to: m.to };
    else if (m.t === 'five') for (const one of [h, this.of(m.with, now)]) one.act = { t: 'five', born: now };
    else if (m.t === 'touch') {
      if (m.at === null) {
        if (h.at && h.left < h.since) h.left = now;
      } else {
        if (!h.at || h.left >= h.since) Object.assign(h, { since: now, spot: null });
        Object.assign(h, { at: m.at, heard: now, left: -Infinity });
      }
    } else {
      if (now - h[m.t] < APART_MS) return false;
      h[m.t] = now;
      if (m.t === 'knock') {
        this.ripples = [...this.ripples.filter((r) => r.seat !== seat), { seat, at: m.at, born: now }];
        // The knuckles come down where they knocked, wherever the hand was before.
        if (!h.at || h.left >= h.since) Object.assign(h, { at: m.at, since: now, left: now + KNOCK_MS, heard: now, spot: null });
      }
    }
    return true;
  }

  /** Our own knock: the table answers the finger, with no hand over it. */
  mine(seat: SeatId, at: Touch, now: number): void {
    this.ripples = [...this.ripples.filter((r) => r.seat !== seat), { seat, at, born: now }];
  }

  /** What to draw now. `still` is motion off. Nothing to draw means nothing will change until the next `hear`. */
  look(table: TouchTable, now: number, still: boolean): { hands: ShownHand[]; ripples: Ripple[] } {
    const dt = Math.min(100, now - this.last);
    this.last = now;
    const hands: ShownHand[] = [];
    for (const [seat, h] of this.hands) {
      if (h.act && now - h.act.born >= ACT_MS[h.act.t]) h.act = null;
      const acting = h.act && this.acting(table, seat, h.act, now, still);
      if (acting) {
        hands.push(acting);
        h.spot = null;
        continue;
      }
      if (h.at && h.left < h.since && now - h.heard > LOST_MS) h.left = now;
      const waving = now - h.wave < WAVE_MS;
      const gone = h.at && h.left >= h.since && now - h.left > FADE_MS;
      if (gone) Object.assign(h, { at: null, spot: null });
      if (!h.at && !waving) {
        if (now - h.knock > KNOCK_MS) this.hands.delete(seat);
        continue;
      }
      const target = h.at ? spotOf(table, seat, h.at) : hello(table, seat);
      if (!target) continue;
      let alpha = h.at ? clamp((now - h.since) / FADE_MS) * (h.left >= h.since ? 1 - clamp((now - h.left) / FADE_MS) : 1) : 0;
      if (waving) alpha = Math.max(alpha, clamp((now - h.wave) / FADE_MS) * clamp((h.wave + WAVE_MS - now) / FADE_MS));
      if (!h.spot) [h.spot, h.settled] = [target, now];
      else if (!still) {
        const k = 1 - Math.exp(-dt / GLIDE_MS);
        h.spot = { x: h.spot.x + (target.x - h.spot.x) * k, y: h.spot.y + (target.y - h.spot.y) * k };
      } else if (now - h.settled >= STILL_MS && (target.x !== h.spot.x || target.y !== h.spot.y)) [h.spot, h.settled] = [target, now];
      const k = (now - h.knock) / KNOCK_MS;
      const knocking = k < 1;
      hands.push({
        seat,
        pose: knocking ? 'fist' : waving ? 'open' : 'point',
        ...h.spot,
        // Two raps: down, up, down, away.
        lift: still ? 0 : knocking ? Math.abs(Math.sin(k * Math.PI * 2)) * 0.5 : waving ? 0.35 : 0,
        rock: waving && !still ? Math.sin(((now - h.wave) / WAVE_MS) * Math.PI * 6) * 22 : 0,
        alpha: still ? Math.round(alpha) : alpha,
      });
    }
    this.ripples = this.ripples.filter((r) => now - r.born < RIPPLE_MS);
    const ripples = this.ripples.flatMap((r) => {
      const at = spotOf(table, r.seat, r.at);
      return at ? [{ seat: r.seat, ...at, age: still ? 0.4 : (now - r.born) / RIPPLE_MS }] : [];
    });
    return { hands: hands.filter((h) => h.alpha > 0), ripples };
  }

  private acting(table: TouchTable, seat: SeatId, act: NonNullable<Hand['act']>, now: number, still: boolean): ShownHand | null {
    const [mine, home] = [table.seats[seat], hello(table, seat)];
    if (!mine || !home) return null;
    const [age, ms] = [now - act.born, ACT_MS[act.t]];
    const k = clamp(age / ms);
    const alpha = still ? 1 : clamp(age / FADE_MS) * clamp((ms - age) / FADE_MS);
    if (act.t === 'raise') return { seat, pose: 'open', ...home, lift: still ? 0 : 0.5, rock: still ? 0 : Math.sin(age / 260) * 7, alpha };
    if (act.t === 'nudge') {
      const them = table.seats[act.to!];
      if (!them) return null;
      // Two taps on the table in front of them, clear of the cards in their hand.
      return { seat, pose: 'point', ...towards(them, table.top, 0.36), lift: still ? 0 : Math.abs(Math.cos(k * Math.PI * 2)) * 0.4, rock: 0, alpha };
    }
    // They come in from their own sides, meet in the middle, and draw back.
    const gap = still ? 0.1 : k < MEET ? 0.7 - 0.62 * (k / MEET) ** 2 : 0.08 + 0.3 * (1 - (1 - (k - MEET) / (1 - MEET)) ** 3);
    return { seat, pose: 'open', ...towards(table.top, mine, gap), lift: still ? 0 : 0.3, rock: 0, alpha };
  }

  /** True while anything is on show or about to be. */
  get busy(): boolean {
    return this.hands.size > 0 || this.ripples.length > 0;
  }
}

/** Where a player waves from when their hand is not on the table: just in from their seat. */
function hello(t: TouchTable, seat: SeatId): XY | null {
  const s = t.seats[seat];
  return s ? { x: s.x + (t.top.x - s.x) * 0.3, y: s.y + (t.top.y - s.y) * 0.3 } : null;
}
