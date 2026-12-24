// What a player does to the whole table or to one player: shakes it, puts a hand up for a high five, nudges whoever is due to move. The room
// decides whether it happens (docs/mvp-interfaces.md); this offers it, and stops offering while the room would say no.
import { RAISE_MS, type ClientMessage, type Frame, type HandShown, type SeatId, type ServerMessage } from '@boardgamecommons/core';
import { NUDGE_AFTER_MS, SHAKE_REST_MS, TABLE_REST_MS } from '@boardgamecommons/core/room';
import { useEffect, useMemo, useRef, useState } from 'react';
import { settings } from './store.ts';

type Force = { x: number | null; y: number | null; z: number | null };
/** Metres a second squared, with gravity taken off: past what a pocket or a walk gives. */
const HARD = 9;
const SWINGS = 4;
const SWING_MS = 900;
/** A shake that answers the button. */
const PRESSED = 0.75;
/** A phone put down after a piece is let go, or after its player has talked, isn't being shaken. */
const STEADY_MS = 1000;

/** Reads a phone's movement, and says how hard it was shaken once it has gone back and forth enough. */
export class ShakeReader {
  private pull = { x: 0, y: 0, z: 0 };
  private started = false;
  private way: { x: number; y: number; z: number } | null = null;
  private swings: { at: number; size: number }[] = [];

  read(g: Force | null, now: number): number | null {
    if (!g || g.x === null || g.y === null || g.z === null) return null;
    if (!this.started) [this.pull, this.started] = [{ x: g.x, y: g.y, z: g.z }, true];
    const d = { x: 0, y: 0, z: 0 };
    for (const k of ['x', 'y', 'z'] as const) {
      this.pull[k] += (g[k]! - this.pull[k]) * 0.1;
      d[k] = g[k]! - this.pull[k];
    }
    const size = Math.hypot(d.x, d.y, d.z);
    if (size < HARD) return null;
    if (this.way && d.x * this.way.x + d.y * this.way.y + d.z * this.way.z < 0) this.swings.push({ at: now, size });
    this.way = d;
    this.swings = this.swings.filter((s) => now - s.at < SWING_MS);
    if (this.swings.length < SWINGS) return null;
    const power = Math.max(0.35, Math.min(1, Math.max(...this.swings.map((s) => s.size)) / 28));
    this.swings = [];
    return power;
  }
}

type AsksFirst = { requestPermission?: () => Promise<string> };

/** Which turn of a seat this is, so a new one can be told from the last. */
const turnOf = (f: Frame, seat: SeatId) => `${seat}:${f.log.findLast((e) => e.seat === seat)?.seq ?? 0}`;

/** Whether moving this phone may shake the table. The button is a choice each time; a phone also moves by accident. */
const sharesMovement = () => settings().shareTouch !== false;

/** `on` while this player sits at a table of several devices that has begun, in a game that can show these. `hiddenSeats` are the players they
 * have muted or blocked. */
export function useGestures({ on, frame, hiddenSeats, tell }: { on: boolean; frame: Frame | null; hiddenSeats: string; tell(m: ClientMessage): void }) {
  const [, look] = useState(0);
  const timers = useRef(new Set<ReturnType<typeof setTimeout>>());
  const rest = useRef({ raise: 0, shake: 0 });
  const handUp = useRef(0);
  /** Since when this page has seen each turn, and the turns nobody may nudge any more. */
  const turns = useRef(new Map<string, number>());
  const steady = useRef(0);
  /** Why the phone's movement is no shake now. */
  const held = useRef(new Set<'piece' | 'talk'>());
  const again = (ms: number) => {
    look((n) => n + 1);
    const t = setTimeout(() => (timers.current.delete(t), look((n) => n + 1)), Math.max(0, ms) + 20);
    timers.current.add(t);
  };
  useEffect(() => () => timers.current.forEach(clearTimeout), []);

  const me = frame?.seat ?? null;
  const due = frame && !frame.outcome && !frame.asking && on ? frame.activeSeats.filter((s) => s !== me && !frame.bots.includes(s)).map((s) => turnOf(frame, s)) : [];
  useEffect(() => {
    const was = turns.current;
    turns.current = new Map(due.map((k) => [k, was.get(k) ?? Date.now()]));
    if (due.some((k) => !was.has(k))) again(NUDGE_AFTER_MS);
  }, [due.join(' ')]);

  const latest = useRef({ on, frame, hiddenSeats, tell });
  latest.current = { on, frame, hiddenSeats, tell };
  const act = useMemo(() => {
    const restFor = (what: 'raise' | 'shake', ms: number) => {
      rest.current[what] = Math.max(rest.current[what], Date.now() + ms);
      again(ms);
    };
    const done = (seat: SeatId) => {
      const { frame } = latest.current;
      if (frame) turns.current.set(turnOf(frame, seat), Infinity);
      look((n) => n + 1);
    };
    const shake = (power: number) => {
      if (latest.current.on && Date.now() >= rest.current.shake) latest.current.tell({ t: 'shake', power });
    };
    return {
      shake() {
        shake(PRESSED);
        // An iPhone shares its movement only once it has been asked for with a press.
        if (sharesMovement()) void (globalThis.DeviceMotionEvent as AsksFirst | undefined)?.requestPermission?.().catch(() => {});
      },
      raise() {
        const { on, hiddenSeats, tell } = latest.current;
        if (on) tell({ t: 'raise', ...(hiddenSeats ? { hides: hiddenSeats.split(' ') } : {}) });
      },
      nudge: (to: SeatId) => latest.current.on && latest.current.tell({ t: 'nudge', to }),
      /** The table's own frame says when a piece is in the hand, and the talk button when it records. */
      holding(now: boolean, what: 'piece' | 'talk' = 'piece') {
        held.current[now ? 'add' : 'delete'](what);
        steady.current = held.current.size ? Infinity : Date.now() + STEADY_MS;
      },
      /** The phone moved. */
      swung: (power: number) => !document.hidden && Date.now() >= steady.current && sharesMovement() && shake(power),
      heard(seat: SeatId, hand: HandShown) {
        const mine = seat === latest.current.frame?.seat;
        if (hand.t === 'shake') restFor('shake', mine ? SHAKE_REST_MS : TABLE_REST_MS);
        else if (hand.t === 'nudge') done(hand.to);
        else if (hand.t === 'raise' && mine) {
          handUp.current = Date.now() + RAISE_MS;
          again(RAISE_MS);
        } else if (hand.t === 'five') {
          handUp.current = 0;
          look((n) => n + 1);
        }
      },
      refused({ what, ms }: Extract<ServerMessage, { t: 'rest' }>, nudged: SeatId | null) {
        if (what !== 'nudge') return restFor(what, ms);
        const { frame } = latest.current;
        if (!nudged || !frame) return;
        if (ms === 0) return done(nudged);
        turns.current.set(turnOf(frame, nudged), Date.now() + ms - NUDGE_AFTER_MS);
        again(ms);
      },
    };
  }, []);

  useEffect(() => {
    if (!on || !('DeviceMotionEvent' in window)) return;
    const reader = new ShakeReader();
    const moved = (e: DeviceMotionEvent) => {
      const power = reader.read(e.accelerationIncludingGravity, performance.now());
      if (power !== null) act.swung(power);
    };
    addEventListener('devicemotion', moved);
    return () => removeEventListener('devicemotion', moved);
  }, [on]);

  const now = Date.now();
  return {
    ...act,
    on,
    resting: { shake: now < rest.current.shake, raise: now < rest.current.raise },
    handUp: now < handUp.current,
    mayNudge: (seat: SeatId) => !!frame && due.includes(turnOf(frame, seat)) && now - (turns.current.get(turnOf(frame, seat)) ?? now) >= NUDGE_AFTER_MS,
  };
}
