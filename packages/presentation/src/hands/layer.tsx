// The layer over the stage that shows the other players' hands, and turns this player's finger on the bare table into a gesture.
// It is a picture only: hands never cover a target, and a screen reader hears a knock or a wave once and nothing for pointing.
import { SEAT_SHAPES, type SeatId } from '@boardgamecommons/core';
import { useEffect, useMemo, useRef, useState } from 'react';
import { feel } from '../feel.ts';
import { perform } from '../figures/seats.ts';
import { LiveAnnouncer, createLiveAnnouncerController } from '../live-announcer.ts';
import { motionOff } from '../motion-setting.ts';
import { actsFor } from './acts.ts';
import { handColour } from './colour.ts';
import { Gesture, HOLD_MS, SLOP } from './gesture.ts';
import { Hands, KEEP_MS } from './hands.ts';
import { rattle } from '../shake.ts';
import { startsAt, touchAt, type HandMoment, type HandShown, type Touch, type TouchTable, type XY } from './touch.ts';

/** Carries what other players do to the layer, outside React: a moving hand never re-renders the table. */
export interface HandsFeed {
  hear(seat: SeatId, moment: HandShown): void;
  listen(f: (seat: SeatId, moment: HandShown) => void): () => void;
}

export function makeHandsFeed(): HandsFeed {
  const heard = new Set<(seat: SeatId, moment: HandShown) => void>();
  return {
    hear(seat, moment) {
      for (const f of heard) f(seat, moment);
    },
    listen(f) {
      heard.add(f);
      return () => void heard.delete(f);
    },
  };
}

/** A pointing hand moves at most this often for others. Their screens glide it between places. The room drops more than 10 a second. */
const SEND_MS = 150;
/** Half a fingertip, in CSS px: this near a private thing counts as on it. */
const FINGER = 22;
/** A screen reader hears about one player's knocks and waves no more often than this. */
const SAY_MS = 4000;
/** Things over the stage that take a press themselves. The mirror's own targets are in the table's boxes. */
const CONTROLS = 'button:not(.mirror-target), a, input, select, textarea, [role=dialog], [data-drag], [data-play]';

/** From here to the edge of the bare table a finger can take hold of it: drawn outwards this far, in CSS px, it is a shake. */
const RIM = 0.8;
const PULL = 28;
const RIM_MS = 1600;

const same = (a: Touch | null, b: Touch | null) => JSON.stringify(a) === JSON.stringify(b);

export interface HandsLayerProps {
  table: TouchTable;
  /** The stage's size in the table's units. The layer covers its parent, which must be that shape. */
  width: number;
  height: number;
  /** Every seat in order, for its colour and shape. */
  seats: readonly SeatId[];
  /** This player's seat; null for someone watching, who only sees. */
  me: SeatId | null;
  /** Players muted or blocked on this screen. */
  hidden: ReadonlySet<SeatId>;
  feed: HandsFeed;
  /** Sends what this player does. Leave it out to show hands and share none. */
  send?: (m: HandMoment) => void;
  nameOf(seat: SeatId): string;
  contrast: boolean;
  /** Whether this player has a piece in the hand, or had a moment ago. A shake then lights the rim and moves nothing. */
  held?: () => boolean;
}

export function HandsLayer(props: HandsLayerProps) {
  const canvas = useRef<HTMLCanvasElement>(null);
  const rim = useRef<HTMLSpanElement>(null);
  const hands = useMemo(() => new Hands(), []);
  // Hands have a region of their own, so a knock never takes the place of what the game was about to say, such as what a search found.
  const [words, setWords] = useState('');
  const now = useRef(props);
  now.current = props;
  const wake = useRef(() => {});
  const recheck = useRef(() => {});

  // Before the browser paints again, so a muted player's hand is never seen one frame longer.
  useMemo(() => hands.hide(props.hidden), [hands, props.hidden]);

  useEffect(() => {
    const el = canvas.current!;
    const g = el.getContext('2d')!;
    let frame = 0;
    let clean = true;
    type Art = typeof import('./draw.ts');
    let art: Art | undefined;
    let loading = false;
    let disposed = false;
    const draw = ({ glove, paintHand, paintRipple }: Art) => {
      frame = 0;
      const { table, width, height, seats, contrast } = now.current;
      const box = el.getBoundingClientRect();
      if (!box.width) return;
      const dpr = Math.min(devicePixelRatio || 1, 2);
      const [w, h] = [Math.round(box.width * dpr), Math.round(box.height * dpr)];
      if (el.width !== w || el.height !== h) [el.width, el.height] = [w, h];
      const { hands: shown, ripples } = hands.look(table, performance.now(), motionOff());
      g.setTransform(1, 0, 0, 1, 0, 0);
      if (!clean) g.clearRect(0, 0, w, h);
      clean = !shown.length && !ripples.length;
      g.setTransform(w / width, 0, 0, h / height, 0, 0);
      // A hand is about the size of a fingertip target on a phone, and no larger than two on a big screen.
      const size = Math.max(30, Math.min(52, Math.min(box.width, box.height) * 0.075)) * (width / box.width);
      for (const r of ripples) paintRipple(g, r, size, glove(seats.indexOf(r.seat), contrast));
      for (const one of shown) paintHand(g, one, table.seats[one.seat] ?? table.top, size, glove(seats.indexOf(one.seat), contrast));
      el.dataset.hands = shown.map((s) => `${s.seat}:${s.pose}`).join(' ');
      if (hands.busy) wake.current();
    };
    // Only tables showing a hand or ripple need the artwork. Input and announcements stay live.
    wake.current = () => {
      if (frame || loading || disposed) return;
      const ready = art;
      if (ready) {
        frame = requestAnimationFrame(() => draw(ready));
        return;
      }
      loading = true;
      import('./draw.ts').then((module) => {
        if (disposed) return;
        art = module;
        loading = false;
        wake.current();
      }, () => { loading = false; });
    };
    const voice = createLiveAnnouncerController();
    voice.subscribe(setWords);
    const spoke = new Map<string, number>();
    const quake = (seat: SeatId, m: Extract<HandShown, { t: 'shake' }>) => {
      const { seats, held } = now.current;
      const [light, still, holding] = [rim.current!, motionOff(), held?.() ?? false];
      const main = handColour(seats.indexOf(seat) % SEAT_SHAPES.length);
      light.style.boxShadow = `inset 0 0 0 4px ${main}, inset 0 0 36px ${main}`;
      light.animate({ opacity: still ? [1, 1] : [0, 1, 1, 0], offset: still ? [0, 1] : [0, 0.05, 0.5, 1] }, RIM_MS);
      el.dataset.shook = `${seat}:${still || holding ? 'still' : 'moved'}`;
      if (!document.hidden && !holding) feel('shake', 'tile', 0.5 + m.power * 0.5);
      if (still || holding) return;
      rattle(m);
      for (const s of seats) perform(s, 'wobble');
      // The table itself gives a little. The stage's own margin holds it, so nothing starts to scroll.
      const far = 6 * m.power;
      const steps = Array.from({ length: 15 }, (_, i) => {
        const left = (1 - i / 14) ** 2 * far;
        return { transform: `translate(${(Math.sin(i * 2.1 + (m.seed % 7)) * left).toFixed(2)}px, ${(Math.cos(i * 2.7 + (m.seed % 5)) * left).toFixed(2)}px)` };
      });
      el.parentElement!.animate([{ transform: 'none' }, ...steps], { duration: 620 });
    };
    /** The figures at the seats do it too, looking at whoever it is for. */
    const act = (seat: SeatId, m: HandShown) => {
      const { table, width } = now.current;
      const box = el.getBoundingClientRect();
      const k = box.width / width;
      for (const [who, does, to] of actsFor(seat, m)) {
        const at = to && table.seats[to];
        perform(who, does, at ? { towards: { x: box.left + at.x * k, y: box.top + at.y * k } } : {});
      }
    };
    const quiet = now.current.feed.listen((seat, m) => {
      const { me, seats, hidden, nameOf } = now.current;
      const mine = seat === me;
      if (!seats.includes(seat)) return;
      if (mine && (m.t === 'touch' || m.t === 'knock' || m.t === 'wave')) return act(seat, m);
      const t = performance.now();
      if (m.t === 'shake') {
        if (hidden.has(seat)) return;
        quake(seat, m);
      } else {
        if (!hands.hear(seat, m, t)) return;
        wake.current();
        act(seat, m);
        const mood = m.t === 'knock' ? 'their-knock' : m.t === 'wave' ? 'their-wave' : m.t === 'raise' ? !mine && 'their-wave' : m.t === 'nudge' ? m.to === me && 'nudge' : m.t === 'five' && 'five';
        if (mood && !document.hidden) feel(mood);
      }
      if (m.t === 'touch' || (mine && m.t !== 'five')) return;
      // A nudge and a high five are always said: the room lets few through.
      if (m.t !== 'nudge' && m.t !== 'five' && t - (spoke.get(seat) ?? -Infinity) < SAY_MS) return;
      spoke.set(seat, t);
      const said =
        m.t === 'knock' ? 'knocked on the table'
        : m.t === 'wave' ? 'waved'
        : m.t === 'raise' ? 'has a hand up for a high five'
        : m.t === 'shake' ? 'shook the table'
        : m.t === 'nudge' ? (m.to === me ? 'nudged you. It is your turn.' : `nudged ${nameOf(m.to)}`)
        : `and ${m.with === me ? 'you' : nameOf(m.with)} high-fived`;
      voice.announce(`${nameOf(seat)} ${said}`);
    });
    return () => {
      disposed = true;
      quiet();
      voice.dispose();
      cancelAnimationFrame(frame);
    };
  }, [hands, props.feed]);

  // A press is read from the document, before anything on the stage can take it, and only where the table says a gesture may start.
  useEffect(() => {
    const stage = canvas.current!.parentElement!;
    let finger: number | null = null;
    let last: { x: number; y: number } = { x: 0, y: 0 };
    let sent: Touch | null = null;
    let sentAt = -Infinity;
    let timer: ReturnType<typeof setTimeout> | undefined;
    let pointing = false;
    let knocks = false;
    /** Where a finger took the table by its edge, and how far out it has drawn it. */
    let edge: { x: number; y: number; out: XY } | null = null;
    let pull: number | null = null;
    /** The finger pointed, so the click its lift makes is not a tap on what is under it. */
    let pointed = -Infinity;

    const units = (x: number, y: number) => {
      const box = stage.getBoundingClientRect();
      const k = now.current.width / box.width;
      return { x: (x - box.left) * k, y: (y - box.top) * k, finger: FINGER * k };
    };
    const touching = (): Touch | null => {
      const { me, table } = now.current;
      const p = units(last.x, last.y);
      return me === null ? null : touchAt(table, me, p.x, p.y, p.finger);
    };
    /** Sends where the finger is, at most every SEND_MS, and again now and then while it rests. */
    const share = () => {
      if (!pointing) return;
      clearTimeout(timer);
      const t = performance.now();
      const next = touching();
      // A finger that slides onto something private leaves the table for others at once.
      if (next === null ? sent !== null : t - sentAt >= (same(next, sent) ? KEEP_MS : SEND_MS)) {
        [sent, sentAt] = [next, t];
        now.current.send?.({ t: 'touch', at: next });
      }
      timer = setTimeout(share, Math.max(50, sentAt + (same(next, sent) ? KEEP_MS : SEND_MS) - t));
    };
    const gesture = new Gesture((e) => {
      const { me, send } = now.current;
      if (me === null || !send) return;
      if (e === 'knock') {
        if (!knocks) return;
        // Asked again on the way up: the thing under the finger may have become a choice since it came down.
        const at = touching();
        if (!at) return;
        hands.mine(me, at, performance.now());
        wake.current();
        feel('knock');
        send({ t: 'knock', at });
      } else if (e === 'wave') send({ t: 'wave' });
      else if (e === 'point') {
        pointing = true;
        share();
      } else if (e === 'end') {
        pointing = false;
        pointed = performance.now();
        clearTimeout(timer);
        if (sent !== null) send({ t: 'touch', at: null });
        sent = null;
      }
    });
    recheck.current = share;

    const press = (e: PointerEvent) => {
      if (finger !== null || e.button || !e.isPrimary || !now.current.send || now.current.me === null) return;
      const target = e.target as Element;
      if (!stage.contains(target) || target.closest(CONTROLS)) return;
      const p = units(e.clientX, e.clientY);
      const start = startsAt(now.current.table, now.current.me, p.x, p.y, p.finger);
      if (!start) return;
      knocks = start === 'tap';
      finger = e.pointerId;
      last = { x: e.clientX, y: e.clientY };
      const at = knocks ? touching() : null;
      const { top } = now.current.table;
      const away = Math.hypot(p.x - top.x, p.y - top.y);
      edge = at && 'x' in at && Math.hypot(at.x, at.y) >= RIM ? { ...last, out: { x: (p.x - top.x) / away, y: (p.y - top.y) / away } } : null;
      pull = null;
      gesture.press(e.clientX, e.clientY, performance.now());
      timer = setTimeout(() => gesture.tick(performance.now()), HOLD_MS);
    };
    const move = (e: PointerEvent) => {
      if (e.pointerId !== finger) return;
      last = { x: e.clientX, y: e.clientY };
      if (edge && !pointing) {
        const [dx, dy] = [e.clientX - edge.x, e.clientY - edge.y];
        const out = dx * edge.out.x + dy * edge.out.y;
        // Outwards from the start is a pull; any other way is a finger on the table.
        if (pull === null && Math.hypot(dx, dy) > SLOP) {
          if (out < Math.hypot(dx, dy) * 0.7) edge = null;
          else {
            clearTimeout(timer);
            gesture.cancel();
          }
        }
        if (edge && Math.hypot(dx, dy) > SLOP) pull = out;
        if (pull !== null) {
          const give = Math.max(0, Math.min(6, pull * 0.1));
          if (!motionOff()) stage.style.translate = `${(edge?.out.x ?? 0) * give}px ${(edge?.out.y ?? 0) * give}px`;
          return;
        }
      }
      gesture.move(e.clientX, e.clientY, performance.now());
      share();
    };
    const lift = (e: PointerEvent) => {
      if (e.pointerId !== finger) return;
      finger = null;
      clearTimeout(timer);
      if (pull !== null) {
        const far = pull;
        letGo();
        if (e.type === 'pointerup' && far >= PULL) now.current.send?.({ t: 'shake', power: Math.max(0.35, Math.min(1, far / 110)) });
        return;
      }
      edge = null;
      if (e.type === 'pointerup') gesture.lift(performance.now());
      else gesture.cancel();
    };
    const letGo = () => {
      [edge, pull] = [null, null];
      stage.style.translate = '';
      pointed = performance.now(); // the click after a pull is no tap either
    };
    const leave = (e?: Event) => {
      // A button losing the focus is heard here too, and a tap on the table does that.
      if (e?.type === 'blur' && e.target !== window) return;
      finger = null;
      if (pull !== null) letGo();
      edge = null;
      clearTimeout(timer);
      gesture.cancel();
    };
    const click = (e: MouseEvent) => {
      if (e.detail > 0 && performance.now() - pointed < 300 && stage.contains(e.target as Element)) e.stopPropagation();
      pointed = -Infinity;
    };
    const menu = (e: Event) => finger !== null && e.preventDefault();
    const on: [EventTarget, string, (e: never) => void][] = [[document, 'pointerdown', press], [document, 'pointermove', move], [document, 'pointerup', lift], [document, 'pointercancel', lift], [document, 'click', click], [document, 'visibilitychange', leave], [window, 'blur', leave], [stage, 'contextmenu', menu]];
    for (const [to, type, f] of on) to.addEventListener(type, f as EventListener, true);
    // Sliding a finger over the table points. It still scrolls a stage that is wider or taller than its room, and two fingers still zoom.
    const area = stage.parentElement;
    const fit = () => void (stage.style.touchAction = now.current.send && area && area.scrollWidth <= area.clientWidth + 1 && area.scrollHeight <= area.clientHeight + 1 ? 'pinch-zoom' : '');
    const ro = new ResizeObserver(fit);
    ro.observe(stage);
    if (area) ro.observe(area);
    return () => {
      leave();
      ro.disconnect();
      stage.style.touchAction = '';
      for (const [to, type, f] of on) to.removeEventListener(type, f as EventListener, true);
    };
  }, [hands, props.me, Boolean(props.send)]);

  // The game moved on under a resting finger: what it is on may have just become a choice.
  useEffect(() => {
    recheck.current();
    if (hands.busy) wake.current();
  }, [hands, props.table]);

  return (
    <>
      <canvas ref={canvas} aria-hidden="true" className="hands" style={{ position: 'absolute', inset: 0, width: '100%', height: '100%', pointerEvents: 'none', zIndex: 2 }} />
      <span ref={rim} aria-hidden="true" className="rim" style={{ position: 'absolute', inset: 0, borderRadius: 'inherit', pointerEvents: 'none', opacity: 0, zIndex: 2 }} />
      <LiveAnnouncer message={words} of="hands" />
    </>
  );
}
