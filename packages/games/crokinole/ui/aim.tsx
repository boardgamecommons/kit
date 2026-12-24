// Taking aim. A finger or a mouse pulls back from anywhere on the table and lets go, as with a sling: the disc leaves the other way, harder
// the longer the pull. A tap aims at the place it touches, moves the disc along its line or sets the strength, and a tap on the disc flicks it.
// The keyboard has the same three things to set, each a slider that lies where it acts. Whatever the hand, the guide shows the same truth: where
// the disc goes until it touches something, and how far a finger's wobble may throw it off.
import type { Json, ToGame } from '@boardgamecommons/core';
import { feel, HC_MARK, motionSpeed } from '@boardgamecommons/presentation';
import { useEffect, useLayoutEffect, useRef, useState, type CSSProperties, type KeyboardEvent, type PointerEvent, type ReactNode } from 'react';
import { free, POWER, REACH, speedOf, startSpot, WIDEST, wobble, worth, type Disc } from '../src/index.ts';
import { DISC, HOLE, PEG, PEGS, RING, rotate, TICKS, type Hit, type Spot } from '../src/physics.ts';
import { onLine, placeOf, sideName, spotAt, tenth, type Aim, type Board, type CrokinoleScene } from './model.ts';

/** A pull in CSS px: shorter than `least` flicks nothing, and `most` is full strength. The first part of it is the finest. */
const PULL = { least: 16, most: 210, curve: 1.6 };
const strengthOf = (px: number) => (px < PULL.least ? 0 : Math.max(1, Math.round(POWER * Math.min(1, (px - PULL.least) / (PULL.most - PULL.least)) ** PULL.curve)));
const held = (n: number, low: number, high: number) => Math.min(high, Math.max(low, n));
/** Friction, in thousandths of an inch a second, every second: physics.ts takes 27/1024 off each tick. */
const SLOWS = (27 * TICKS * TICKS) / 1024;

export interface Ahead {
  /** Where the disc's middle gets to before it touches anything, on the board. */
  end: Spot;
  meets: { kind: 'disc'; disc: Disc } | { kind: 'peg'; at: Spot } | { kind: 'edge' } | null;
  /** It passes over the hole, or stops at it. */
  hole: boolean;
}
/** What lies ahead of a flick with no wobble in it. */
export function ahead(aim: Pick<Aim, 'from' | 'angle' | 'power'>, discs: readonly Disc[], face: number): Ahead {
  const at = startSpot(aim.from, face);
  const heading = ((face - aim.from + 27000 + aim.angle) * Math.PI) / 18000;
  const [ux, uy] = [Math.cos(heading), Math.sin(heading)];
  let far = speedOf(aim.power) ** 2 / (2 * SLOWS);
  let meets: Ahead['meets'] = null;
  const touch = (p: Spot, near: number, what: NonNullable<Ahead['meets']>) => {
    const [dx, dy] = [p.x - at.x, p.y - at.y];
    const along = dx * ux + dy * uy;
    const off2 = dx * dx + dy * dy - along * along;
    if (along <= 0 || off2 >= near * near) return;
    const t = along - Math.sqrt(near * near - off2);
    if (t < far) [far, meets] = [Math.max(0, t), what];
  };
  for (const disc of discs) touch(disc, 2 * DISC, { kind: 'disc', disc });
  for (const p of PEGS) touch(p, DISC + PEG, { kind: 'peg', at: p });
  const b = at.x * ux + at.y * uy;
  const edge = -b + Math.sqrt(b * b - (at.x * at.x + at.y * at.y) + RING.edge * RING.edge);
  if (edge < far) [far, meets] = [edge, { kind: 'edge' }];
  const middle = -b;
  const end = { x: at.x + ux * far, y: at.y + uy * far };
  // One that stops with its middle just short of the hole tips in as well.
  return { end, meets, hole: middle > 0 && Math.abs(at.x * uy - at.y * ux) < HOLE && (middle <= far || Math.hypot(end.x, end.y) < HOLE) };
}

const side = (n: number, unit = '') => (n === 0 ? 'straight ahead' : `${Math.abs(n)}${unit} to the ${n > 0 ? 'right' : 'left'}`);
/** The guide in words. */
export function aheadInWords(a: Ahead, whose: (d: Disc) => string): string {
  const over = a.hole ? 'over the hole, then ' : '';
  if (a.meets?.kind === 'disc') return `${over}hits ${whose(a.meets.disc)} disc`;
  if (a.meets?.kind === 'peg') return `${over}hits a peg`;
  if (a.meets?.kind === 'edge') return `${over}runs off the board`;
  const ring = worth(a.end);
  return a.hole && Math.hypot(a.end.x, a.end.y) < HOLE ? 'stops at the hole' : `${over}stops ${ring ? `in the ${ring} ring` : 'on the outer line'}`;
}

type Grip = { id: number; x: number; y: number; moved: boolean; what: 'pull' | 'place' | 'aim' | 'strength'; tap: 'disc' | 'line' | 'board' | 'rail' | null; was: Aim };

const HIT = { disc: 'clack', peg: 'post', hole: 'sink', ditch: 'ditch' } as const;
/** How hard two things met, for the ear and the finger. */
export const loud = (h: Hit) => (h.kind === 'hole' ? 1 : held(h.hard / 42_000, 0.08, 1.4));

/** Each hit is heard, and felt, as it is seen. */
function useHits(scene: CrokinoleScene): void {
  const key = scene.sliding?.key;
  useEffect(() => {
    if (!scene.sliding) return;
    feel('lift', 'stone');
    let last = -Infinity;
    const timers = scene.sliding.hits.flatMap((h) => {
      const at = (h.at / TICKS) * 1000;
      // Two discs that keep touching are one sound.
      if (h.kind === 'disc' && at - last < 24) return [];
      last = at;
      return [setTimeout(() => feel(HIT[h.kind], 'stone', loud(h)), at / motionSpeed())];
    });
    return () => timers.forEach(clearTimeout);
  }, [key]);
}

function Slider({ name, value, min, max, step, page, text, style, onChange, onEnter }: { name: string; value: number; min: number; max: number; step: number; page: number; text: string; style: CSSProperties; onChange: (v: number) => void; onEnter: () => void }) {
  const key = (e: KeyboardEvent) => {
    if (e.metaKey || e.ctrlKey || e.altKey) return;
    if (e.key === 'Enter' && !e.repeat) return e.preventDefault(), onEnter();
    const by: Record<string, number> = { ArrowRight: step, ArrowUp: step, ArrowLeft: -step, ArrowDown: -step, PageUp: page, PageDown: -page };
    const to = e.key === 'Home' ? min : e.key === 'End' ? max : e.key in by ? value + by[e.key] : null;
    if (to === null) return;
    e.preventDefault();
    onChange(held(to, min, max));
  };
  return <div className="aim-slider" role="slider" tabIndex={0} data-slider={name} aria-label={name} aria-valuemin={min} aria-valuemax={max} aria-valuenow={value} aria-valuetext={text} style={style} onKeyDown={key} />;
}

export function Over({ scene, msg, propose, choose, contrast }: { scene: CrokinoleScene; msg: ToGame; propose: (m: Json) => void; choose: (local: string | null) => void; contrast: boolean }): ReactNode {
  useHits(scene);
  const root = useRef<HTMLDivElement>(null);
  const grip = useRef<Grip | null>(null);
  const [pull, setPull] = useState<Spot | null>(null);
  /** The slider the keyboard was on when the turn ended: the next turn starts there. */
  const was = useRef<string | null>(null);
  const sent = useRef(-1);
  const now = scene.aiming;
  const open = now !== null;
  useLayoutEffect(() => {
    if (!open) {
      grip.current = null;
      setPull(null);
    } else if (was.current && document.activeElement === document.body) root.current?.querySelector<HTMLElement>(`[data-slider="${was.current}"]`)?.focus();
  }, [open]);
  if (!now) return null;

  const { aim, discs, face } = now;
  const { board, width, height, rail } = scene;
  const set = (to: Partial<Aim>) => choose(JSON.stringify({ ...aim, ...to }));
  const strong = aim.power || 40;
  const flick = (a: Aim) => {
    if (a.power < 1 || sent.current === a.seq) return;
    sent.current = a.seq;
    // The room may refuse, or never hear it: then the player may flick again.
    setTimeout(() => (sent.current = -1), 1500);
    propose({ kind: 'flick', from: a.from, angle: a.angle, power: a.power });
  };
  /** The nearest free place on the line, if there is one close by. */
  const place = (from: number) => {
    for (let off = 0; off <= 600; off += 50) for (const to of [onLine(from + off), onLine(from - off)]) if (free(discs, to, face)) return set({ from: to });
  };
  const start = placeOf(board, startSpot(aim.from, face));

  const at = (e: PointerEvent) => {
    const box = root.current!.getBoundingClientRect();
    return { x: ((e.clientX - box.left) / box.width) * width, y: ((e.clientY - box.top) / box.height) * height, px: width / box.width };
  };
  const angleOf = (dx: number, dy: number) => {
    const turned = (Math.atan2(dy, dx) * 18000) / Math.PI - (27000 - aim.from);
    return ((((turned + 18000) % 36000) + 36000) % 36000) - 18000;
  };
  const toward = (p: Spot) => tenth(held(angleOf(p.x - start.x, p.y - start.y), -WIDEST, WIDEST));
  const fromAt = (p: Spot) => {
    const q = rotate(spotAt(board, p), -face);
    return (Math.atan2(q.x, q.y) * 18000) / Math.PI;
  };
  const strengthAt = (x: number) => Math.round(held((x - rail.x - 14) / (rail.w - 28), 0.01, 1) * POWER);
  const guide = aim.power > 0 ? ahead(aim, discs, face) : null;
  const end = guide && placeOf(board, guide.end);

  const down = (e: PointerEvent<HTMLDivElement>) => {
    if (!e.isPrimary || e.button > 0 || grip.current) return;
    const p = at(e);
    const near = (q: Spot, px: number) => Math.hypot(p.x - q.x, p.y - q.y) < px * p.px;
    // At least 44 px high, however small the table is drawn.
    const over = Math.max(4, (44 * p.px - rail.h) / 2);
    const inRail = p.x > rail.x - 6 && p.x < rail.x + rail.w + 6 && p.y > rail.y - over && p.y < rail.y + rail.h + over;
    const far = Math.hypot(p.x - board.x, p.y - board.y) / board.k;
    const line = Math.abs(far - RING.five) < 20 * p.px / board.k && Math.abs(fromAt(p)) <= REACH + 200;
    const what = inRail ? 'strength' : near(start, 24) ? 'pull' : line ? 'place' : end && !pull && near(end, 22) ? 'aim' : 'pull';
    const tap = inRail ? 'rail' : near(start, 24) ? 'disc' : line ? 'line' : far < 14_600 ? 'board' : null;
    grip.current = { id: e.pointerId, x: p.x, y: p.y, moved: false, what, tap, was: aim };
    e.currentTarget.setPointerCapture(e.pointerId);
  };
  const move = (e: PointerEvent<HTMLDivElement>) => {
    const g = grip.current;
    if (g?.id !== e.pointerId) return;
    const p = at(e);
    const [dx, dy] = [p.x - g.x, p.y - g.y];
    const px = Math.hypot(dx, dy) / p.px;
    if (!g.moved && px < 8) return;
    if (!g.moved && g.what === 'pull') feel('lift', 'stone');
    g.moved = true;
    if (g.what === 'strength') return set({ power: strengthAt(p.x) });
    if (g.what === 'place') return place(fromAt(p));
    if (g.what === 'aim') return set({ angle: toward(p) });
    const power = strengthOf(px);
    setPull({ x: dx, y: dy });
    if (Math.floor(power / 5) !== Math.floor(aim.power / 5)) feel('tick', 'stone');
    if (!power) return set({ power: 0 });
    set({ angle: tenth(held(angleOf(-dx, -dy), -WIDEST, WIDEST)), power });
  };
  const up = (e: PointerEvent<HTMLDivElement>) => {
    const g = grip.current;
    if (g?.id !== e.pointerId) return;
    grip.current = null;
    setPull(null);
    if (e.type === 'pointercancel') return choose(JSON.stringify(g.was));
    if (g.moved) {
      // Brought back to where it began, a pull is taken back.
      if (g.what === 'pull') aim.power ? flick(aim) : choose(JSON.stringify(g.was));
      return;
    }
    if (g.tap === 'disc') return aim.power ? flick(aim) : set({ power: strong });
    if (g.tap === 'rail') return set({ power: strengthAt(g.x) });
    if (g.tap === 'line') return place(fromAt(g));
    if (g.tap === 'board') set({ angle: toward(g), power: strong });
  };

  const v = msg.frame.view as never as Parameters<typeof sideName>[0];
  const whose = (d: Disc) => (d.side === now.side ? 'your own' : `a ${sideName(v, d.side).toLowerCase()}`);
  const words = guide ? aheadInWords(guide, whose) : '';
  const [pw, ph] = [(n: number) => `${(n / width) * 100}%`, (n: number) => `${(n / height) * 100}%`];
  const lie = (x: number, y: number, w: number, h: number): CSSProperties => ({ left: pw(x), top: ph(y), width: pw(w), height: ph(h) });
  const r = DISC * board.k;
  const [left, right] = [-REACH, REACH].map((from) => placeOf(board, startSpot(from, face)));
  const bottom = board.y + RING.five * board.k;
  const enter = () => flick(aim.power ? aim : { ...aim, power: strong });
  const ink = contrast ? HC_MARK.chosen : '#fff3cf';
  const spread = guide && fan(start, end!, wobble(aim.power).angle);
  return (
    <div ref={root} className="aim" data-testid="aim" onFocus={(e) => (was.current = (e.target as HTMLElement).dataset.slider ?? null)} onBlur={(e) => e.relatedTarget && (was.current = null)}>
      <svg viewBox={`0 0 ${width} ${height}`} aria-hidden="true">
        <path className="aim-line" d={`M ${left.x} ${left.y} A ${RING.five * board.k} ${RING.five * board.k} 0 0 0 ${right.x} ${right.y}`} stroke={ink} strokeWidth={Math.max(2, 150 * board.k)} />
        {pull && <path d={`M ${start.x} ${start.y} L ${start.x + pull.x} ${start.y + pull.y}`} stroke={contrast ? HC_MARK.halo : 'rgba(0,0,0,0.45)'} strokeWidth={5} strokeLinecap="round" />}
        {pull && <path d={`M ${start.x} ${start.y} L ${start.x + pull.x} ${start.y + pull.y}`} stroke={ink} strokeWidth={2} strokeLinecap="round" />}
        {pull && <circle cx={start.x + pull.x} cy={start.y + pull.y} r={r * 0.7} fill="none" stroke={ink} strokeWidth={2} />}
        {guide && end && (
          <g data-testid="guide">
            <path d={spread!} fill={contrast ? 'none' : 'rgba(255, 243, 207, 0.2)'} stroke={contrast ? ink : 'none'} strokeWidth={1.5} />
            <path d={`M ${start.x} ${start.y} L ${end.x} ${end.y}`} stroke={contrast ? HC_MARK.halo : 'rgba(0,0,0,0.5)'} strokeWidth={r * 0.34} />
            <path d={`M ${start.x} ${start.y} L ${end.x} ${end.y}`} stroke={ink} strokeWidth={r * 0.17} strokeDasharray={`${r * 0.7} ${r * 0.5}`} />
            {guide.meets?.kind === 'disc' && <Knock from={guide.end} disc={guide.meets.disc} board={board} ink={ink} r={r} />}
            <circle cx={end.x} cy={end.y} r={r} fill="rgba(0,0,0,0.18)" stroke={contrast ? HC_MARK.halo : 'rgba(0,0,0,0.6)'} strokeWidth={r * 0.36} />
            <circle cx={end.x} cy={end.y} r={r} fill="none" stroke={ink} strokeWidth={r * 0.18} />
          </g>
        )}
        <Rail {...rail} power={aim.power} contrast={contrast} />
      </svg>
      <span className="aim-word" aria-hidden="true" style={{ left: pw(rail.x + rail.w / 2), top: ph(rail.y + rail.h * 0.27), fontSize: `max(${(13 / width) * 100}cqw, 0.75rem)`, color: contrast ? '#ffffff' : '#f3ead0' }}>Strength</span>
      <div className="aim-surface" data-play="" onPointerDown={down} onPointerMove={move} onPointerUp={up} onPointerCancel={up} />
      <Slider name="Place on your line" value={Math.round(aim.from / 100)} min={-REACH / 100} max={REACH / 100} step={1} page={5} text={side(Math.round(aim.from / 100), '°').replace('straight ahead', 'the middle')} style={lie(left.x, bottom - 22, right.x - left.x, 44)} onChange={(n) => stepTo(n * 100)} onEnter={enter} />
      <Slider name="Aim" value={aim.angle / 100} min={-WIDEST / 100} max={WIDEST / 100} step={0.5} page={5} text={`${side(aim.angle / 100, '°')}${words && `: ${words}`}`} style={lie((end?.x ?? start.x) - 22, (end?.y ?? start.y - 60) - 22, 44, 44)} onChange={(n) => set({ angle: tenth(n * 100), power: strong })} onEnter={enter} />
      <Slider name="Strength" value={aim.power} min={1} max={POWER} step={1} page={10} text={`${aim.power}${words && `: ${words}`}`} style={lie(rail.x, rail.y, rail.w, rail.h)} onChange={(n) => set({ power: Math.round(n) })} onEnter={enter} />
    </div>
  );

  /** One step along the line by keyboard goes over a disc that lies in the way. */
  function stepTo(from: number): void {
    const way = Math.sign(from - aim.from) || 1;
    for (let to = tenth(from); Math.abs(to) <= REACH; to += way * 50) if (free(discs, to, face)) return set({ from: to });
  }
}

/** The wedge a finger's wobble may throw a disc into. */
function fan(from: Spot, to: Spot, most: number): string {
  const [dx, dy] = [to.x - from.x, to.y - from.y];
  const edge = (a: number) => {
    const [c, s] = [Math.cos((a * Math.PI) / 18000), Math.sin((a * Math.PI) / 18000)];
    return `${from.x + dx * c - dy * s} ${from.y + dx * s + dy * c}`;
  };
  return `M ${edge(-most)} L ${from.x} ${from.y} L ${edge(most)}`;
}

/** The way a disc goes when it is hit. */
function Knock({ from, disc, board, ink, r }: { from: Spot; disc: Disc; board: Board; ink: string; r: number }) {
  const [a, b] = [placeOf(board, from), placeOf(board, disc)];
  const far = Math.hypot(b.x - a.x, b.y - a.y) || 1;
  const [ux, uy] = [(b.x - a.x) / far, (b.y - a.y) / far];
  return <path d={`M ${b.x + ux * r * 1.1} ${b.y + uy * r * 1.1} L ${b.x + ux * r * 3.2} ${b.y + uy * r * 3.2}`} stroke={ink} strokeWidth={r * 0.17} strokeLinecap="round" />;
}

/** The strength rail: a brass groove with ten notches and a peg that slides in it. */
function Rail({ x, y, w, h, power, contrast }: { x: number; y: number; w: number; h: number; power: number; contrast: boolean }) {
  const [a, b, mid] = [x + 14, x + w - 14, y + h * 0.74];
  const at = a + ((b - a) * power) / POWER;
  const ink = contrast ? '#ffffff' : '#e9d3a0';
  return (
    <g>
      <rect x={x} y={y} width={w} height={h} rx={10} fill={contrast ? '#000000' : 'rgba(8, 20, 15, 0.62)'} stroke={contrast ? '#ffffff' : 'rgba(225, 240, 228, 0.22)'} strokeWidth={1.5} />
      {Array.from({ length: 11 }, (_, i) => <path key={i} d={`M ${a + ((b - a) * i) / 10} ${mid - (i % 5 ? 7 : 11)} V ${mid}`} stroke={ink} strokeWidth={i % 5 ? 1 : 1.6} opacity={contrast ? 1 : 0.7} />)}
      <path d={`M ${a} ${mid} H ${b}`} stroke={contrast ? '#ffffff' : '#3a2c16'} strokeWidth={6} strokeLinecap="round" />
      {power > 0 && <path d={`M ${a} ${mid} H ${at}`} stroke={contrast ? HC_MARK.chosen : '#e0a93f'} strokeWidth={4} strokeLinecap="round" />}
      <circle cx={at} cy={mid} r={7.5} fill={contrast ? HC_MARK.chosen : '#f3dca2'} stroke={contrast ? '#000000' : '#5a3d12'} strokeWidth={2} />
    </g>
  );
}
