// Taking aim. A finger or a mouse pulls back from anywhere on the table and lets go, as with a sling: the disc leaves the other way, harder
// the longer the pull. A tap aims at the place it touches, moves the disc along its line or sets the strength, and a tap on the disc flicks it.
// The keyboard has the same three things to set, each a slider that lies where it acts. Whatever the hand, the guide shows the same truth: where
// the disc goes until it touches something, and how far a finger's wobble may throw it off.
import { PULL, strengthOf, swipe } from './gesture.ts';
import { Howler } from 'howler';
import { useRender } from '@base-ui/react/use-render';
import { ahead, aheadInWords } from './guide.ts';
import type { Json, ToGame } from '@boardgamecommons/core';
import { feel, HC_MARK, motionSpeed } from '@boardgamecommons/presentation';
import { useEffect, useLayoutEffect, useRef, useState, type CSSProperties, type KeyboardEvent, type PointerEvent, type ReactNode } from 'react';
import { free, POWER, REACH, speedOf, startSpot, WIDEST, wobble, type Disc } from '../src/index.ts';
import { DISC, RING, rotate, TICKS, type Hit, type Spot } from '../src/physics.ts';
import { RIM, onLine, placeOf, sideName, spotAt, tenth, type Aim, type Board, type CrokinoleScene } from './model.ts';

const held = (n: number, low: number, high: number) => Math.min(high, Math.max(low, n));

const side = (n: number, unit = '') => (n === 0 ? 'straight ahead' : `${Math.abs(n)}${unit} to the ${n > 0 ? 'right' : 'left'}`);
type Grip = { idle?: ReturnType<typeof setTimeout>; sample?: ReturnType<typeof swipe>; id: number; x: number; y: number; moved: boolean; what: 'pull' | 'place' | 'aim' | 'strength'; tap: 'disc' | 'line' | 'board' | 'rail' | null; was: Aim; room: number };

const HIT = { disc: 'clack', peg: 'post', hole: 'sink', ditch: 'ditch' } as const;
/** How hard two things met, for the ear and the finger. */
export const loud = (h: Hit) => (h.kind === 'hole' ? 1 : held(h.hard / 42_000, 0.08, 1.4));

/** Each hit is heard, and felt, as it is seen. */
function useHits(scene: CrokinoleScene): void {
  const key = scene.sliding?.key;
  useEffect(() => {
    if (!scene.sliding) return;
    if (scene.sliding.offset === undefined) feel('lift', 'stone');
    let active = true;
    let foley: typeof import('./foley.ts') | undefined;
    let stop: (() => void) | undefined;
    void import('./foley.ts').then(audio => {
      if (!active) return;
      foley = audio;
      stop = audio.glide(scene);
    });
    let last = -Infinity;
    const offset = scene.sliding.offset ?? 0;
    const timers = scene.sliding.hits.flatMap((h) => {
      const at = (h.at / TICKS) * 1000;
      // Two discs that keep touching are one sound.
      if (h.kind === 'disc' && at - last < 24) return [];
      last = at;
      return [setTimeout(() => {
        feel(HIT[h.kind], 'stone', loud(h) * 0.8);
        foley?.strike(h, scene, loud(h));
      }, Math.max(0, at - offset) / motionSpeed())];
    });
    return () => { active = false; stop?.(); timers.forEach(clearTimeout); };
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
  // The input and its focus halo occupy the entire in-world control, even at minimum strength.
  return useRender({
    render: <input type="range" min={min} max={max} step={step} value={value}
      aria-label={name} aria-valuenow={value} aria-valuetext={text} onKeyDown={key}
      onChange={e => onChange(e.currentTarget.valueAsNumber)} />,
    state: { slider: name },
    props: { className: 'aim-slider', style },
  });
}

export function Over({ scene, msg, propose, choose, contrast }: { scene: CrokinoleScene; msg: ToGame; propose: (m: Json) => void; choose: (local: string | null) => void; contrast: boolean }): ReactNode {
  useHits(scene);
  const root = useRef<HTMLDivElement>(null);
  const grip = useRef<Grip | null>(null);
  const [natural, setNatural] = useState(false);
  const [pull, setPull] = useState<Spot | null>(null);
  /** The slider the keyboard was on when the turn ended: the next turn starts there. */
  const was = useRef<string | null>(null);
  const sent = useRef(-1);
  const now = scene.aiming;
  const open = now !== null;
  useLayoutEffect(() => {
    if (!open) {
      clearTimeout(grip.current?.idle);
      grip.current = null;
      setPull(null);
    } else if (was.current && document.activeElement === document.body) root.current?.querySelector<HTMLElement>(`[data-slider="${was.current}"]`)?.focus();
  }, [open]);
  if (!now) return null;

  const { aim, discs, face } = now;
  const { board, width, height, rail } = scene;
  const set = (to: Partial<Aim>) => choose(JSON.stringify({ ...aim, ...to }));
  const strong = aim.power || 40;
  // A sandboxed frame may only resume Web Audio inside a user gesture.
  const wake = () => {
    if (Howler.ctx?.state === 'suspended') void Howler.ctx.resume().catch(() => {});
  };
  const flick = (a: Aim) => {
    if (a.power < 1 || sent.current === a.seq) return;
    wake();
    sent.current = a.seq;
    // The room may refuse, or never hear it: then the player may flick again.
    setTimeout(() => (sent.current = -1), 1500);
    const target = placeOf(board, ahead(a, discs, face).end);
    const distance = Math.hypot(target.x - start.x, target.y - start.y);
    // Show at most one diameter of free travel. Only the host knows the actual wobble.
    const length = Math.min(distance * 0.55, DISC * 2 * board.k);
    if (length > 0) {
      const part = length / distance;
      scene.launch?.({ key: `pull:${a.seq}:${performance.now()}`, at: [
        [0, start.x, start.y],
        [1000 * length / (board.k * speedOf(a.power)), start.x + (target.x - start.x) * part, start.y + (target.y - start.y) * part],
      ] });
    }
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

  const cancel = () => {
    clearTimeout(grip.current?.idle);
    if (grip.current) choose(JSON.stringify(grip.current.was));
    grip.current = null;
    setPull(null);
  };
  const down = (e: PointerEvent<HTMLDivElement>) => {
    if (!e.isPrimary || grip.current) return cancel();
    if (e.button > 0) return;
    wake();
    const p = at(e);
    const near = (q: Spot, px: number) => Math.hypot(p.x - q.x, p.y - q.y) < px * p.px;
    // At least 44 px high, however small the table is drawn.
    const over = Math.max(4, (44 * p.px - rail.h) / 2);
    const inRail = p.x > rail.x - 6 && p.x < rail.x + rail.w + 6 && p.y > rail.y - over && p.y < rail.y + rail.h + over;
    const far = Math.hypot(p.x - board.x, p.y - board.y) / board.k;
    const line = Math.abs(far - RING.five) < 20 * p.px / board.k && Math.abs(fromAt(p)) <= REACH + 200;
    const what = inRail ? 'strength' : near(start, 24) ? 'pull' : line ? 'place' : end && !pull && near(end, 22) ? 'aim' : 'pull';
    const tap = inRail ? 'rail' : near(start, 24) ? 'disc' : line ? 'line' : far < 14_600 ? 'board' : null;
    grip.current = { id: e.pointerId, x: p.x, y: p.y, moved: false, what, tap, was: aim, room: held(window.innerHeight - e.clientY - 8, 72, PULL.most) };
    if (natural && (inRail || near(start, 28))) {
      grip.current.sample = swipe(e.nativeEvent, 2 * board.k * RIM / p.px);
    }
    e.currentTarget.setPointerCapture(e.pointerId);
  };
  const pulled = (g: Grip, dx: number, dy: number, px: number) => {
    // A forward swipe from the disc works even with no space below the rim.
    const forward = g.tap === 'disc' && Math.abs(angleOf(dx, dy)) <= WIDEST;
    const angle = forward ? angleOf(dx, dy) : angleOf(-dx, -dy);
    return { ...aim, angle: tenth(held(angle, -WIDEST, WIDEST)), power: strengthOf(px, !forward && g.tap === 'disc' ? g.room : PULL.most) };
  };
  const stroke = (sample: ReturnType<typeof swipe>, e: PointerEvent) => {
    for (const point of e.nativeEvent.getCoalescedEvents?.() ?? []) sample(point);
    const v = sample(e.nativeEvent);
    if (!v) return;
    const angle = angleOf(v.x, v.y);
    if (Math.abs(angle) <= WIDEST) return { ...aim, angle: tenth(angle), power: v.power };
  };
  const move = (e: PointerEvent<HTMLDivElement>): void => {
    const g = grip.current;
    if (g?.id !== e.pointerId) return;
    const p = at(e);
    const [dx, dy] = [p.x - g.x, p.y - g.y];
    const px = Math.hypot(dx, dy) / p.px;
    if (g.sample) {
      const shot = stroke(g.sample, e);
      clearTimeout(g.idle);
      if (shot) g.idle = setTimeout(() => {
        if (grip.current === g) set({ power: 0 });
      }, 80);
      setPull({ x: dx, y: dy });
      return set(shot ?? { power: 0 });
    }
    if (!g.moved && px < 8) return;
    if (natural && g.what === 'pull') { g.moved = true; return; }
    if (!g.moved && g.what === 'pull') {
      feel('lift', 'stone');
      // A tangential start slides along the line. Peel away to draw the sling.
      if (g.tap === 'disc' && Math.abs(Math.abs(angleOf(dx, dy)) - 9000) < 1800) g.what = 'place';
    }
    g.moved = true;
    if (g.what === 'strength') return set({ power: strengthAt(p.x) });
    if (g.what === 'place') {
      const away = Math.hypot(p.x - board.x, p.y - board.y) - RING.five * board.k;
      if (Math.abs(away) < 14 * p.px) return place(fromAt(p));
      if (natural) return;
      g.what = 'pull';
      g.tap = 'disc';
      g.x = start.x;
      g.y = start.y;
      g.room = held(window.innerHeight - e.clientY + (p.y - start.y) / p.px - 8, 72, PULL.most);
      return move(e);
    }
    if (g.what === 'aim') return set({ angle: toward(p) });
    const { angle, power } = pulled(g, dx, dy, px);
    setPull({ x: dx, y: dy });
    if (Math.floor(power / 5) !== Math.floor(aim.power / 5)) feel('tick', 'stone');
    set({ angle: power ? angle : g.was.angle, power, raised: !!power });
  };
  const up = (e: PointerEvent<HTMLDivElement>) => {
    const g = grip.current;
    if (g?.id !== e.pointerId) return;
    clearTimeout(g.idle);
    grip.current = null;
    setPull(null);
    if (g.sample) {
      const shot = stroke(g.sample, e);
      return shot ? flick(shot) : choose(JSON.stringify(g.was));
    }
    const p = at(e);
    const dx = p.x - g.x, dy = p.y - g.y;
    const px = Math.hypot(dx, dy) / p.px;
    if (natural && (g.moved || px >= 8)) return;
    if (g.what === 'pull' && (g.moved || px >= 8)) {
      // A fast release can arrive before React paints the last pointer move.
      const final = pulled(g, dx, dy, px);
      return final.power ? flick(final) : choose(JSON.stringify(g.was));
    }
    if (g.moved) return;
    if (g.tap === 'disc') return aim.power ? flick(aim) : set({ power: strong });
    if (g.tap === 'rail') return set({ power: strengthAt(g.x) });
    if (g.tap === 'line') return place(fromAt(g));
    if (g.tap === 'board') set({ angle: toward(g), power: strong });
  };

  const v = msg.frame.view as never as Parameters<typeof sideName>[0];
  const whose = (d: Disc) => (d.side === now.side ? 'your own' : `a ${sideName(v, d.side).toLowerCase()}`);
  const words = guide ? aheadInWords(guide, whose) : '';
  const [pw, ph] = [(n: number) => `${(n / width) * 100}%`, (n: number) => `${(n / height) * 100}%`];
  const lie = (x: number, y: number, w: number, h: number): CSSProperties => ({ left: pw(x + w / 2), top: ph(y + h / 2), width: pw(w), height: ph(h) });
  const r = DISC * board.k;
  const [left, right] = [-REACH, REACH].map((from) => placeOf(board, startSpot(from, face)));
  const bottom = board.y + RING.five * board.k;
  const enter = () => { if (!grip.current) flick(aim.power ? aim : { ...aim, power: strong }); };
  const ink = contrast ? HC_MARK.chosen : '#fff3cf';
  const band = r * (1.55 + aim.power / 200);
  const tether = (q: Spot) => {
    const t = Math.min(1, r * 1.4 / Math.hypot(q.x - start.x, q.y - start.y));
    return `M ${start.x + (q.x - start.x) * t} ${start.y + (q.y - start.y) * t} L ${q.x} ${q.y}`;
  };
  // Keep the handle above the strength rail even on a full thumb pull.
  const reach = pull ? Math.min(1, 4.8 * r / Math.hypot(pull.x, pull.y)) : 0;
  const handle = !natural && pull && { x: start.x + pull.x * reach, y: start.y + pull.y * reach };
  const cord = handle && tether(handle);
  const switchMode = (next: boolean) => { cancel(); setNatural(next); };
  const railLabel = natural ? ph(rail.y + rail.h * 0.5)
    : `min(${ph(rail.y + rail.h * 0.27)}, calc(${ph(rail.y + rail.h * 0.74)} - 9px - 0.375rem))`;
  const feedback = natural && !aim.power ? '↑ Faster' : `${aim.power}%`;
  const spread = guide && fan(start, end!, wobble(aim.power).angle);
  return (
    <div ref={root} className="aim" data-testid="aim" onFocus={(e) => (was.current = (e.target as HTMLElement).dataset.slider ?? null)} onBlur={(e) => e.relatedTarget && (was.current = null)}>
      <svg viewBox={`0 0 ${width} ${height}`} aria-hidden="true">
        <defs><mask id="line-gap"><rect width={width} height={height} fill="white" /><circle cx={start.x} cy={start.y} r={r * 1.45} fill="black" /></mask></defs>
        <path mask="url(#line-gap)" className="aim-line" d={`M ${left.x} ${left.y} A ${RING.five * board.k} ${RING.five * board.k} 0 0 0 ${right.x} ${right.y}`} stroke={ink} strokeWidth={Math.max(2, 150 * board.k)} />
        {pull && <g transform={`translate(${start.x} ${start.y}) rotate(-90)`}>
          <circle r={band} stroke={contrast ? HC_MARK.halo : '#183228'} strokeWidth={4} />
          <circle r={band} pathLength={100} stroke={contrast ? ink : '#5edda3'} strokeWidth={3} strokeDasharray={`${aim.power} 100`} />
        </g>}
        {cord && <path d={cord} stroke={contrast ? HC_MARK.halo : 'rgba(0,0,0,0.45)'} strokeWidth={5} strokeLinecap="round" />}
        {cord && <path d={cord} stroke={contrast ? ink : '#5edda3'} strokeWidth={2 + aim.power / 40} strokeLinecap="round" />}
        {handle && <circle cx={handle.x} cy={handle.y} r={r * 0.7} fill="none" stroke={ink} strokeWidth={2} />}
        {guide && end && (
          <g data-testid="guide">
            <path d={spread!} fill={contrast ? 'none' : 'rgba(255, 243, 207, 0.2)'} stroke={contrast ? ink : 'none'} strokeWidth={1.5} />
            <path d={tether(end)} stroke={contrast ? HC_MARK.halo : 'rgba(0,0,0,0.5)'} strokeWidth={r * 0.26} />
            <path d={tether(end)} stroke={ink} strokeWidth={r * 0.17} strokeLinecap="round" strokeDasharray={`${r * 0.25} ${r * 0.72}`} />
            {guide.meets?.kind === 'disc' && <Knock from={guide.end} disc={guide.meets.disc} board={board} ink={ink} r={r} />}
            <circle cx={end.x} cy={end.y} r={r} fill="rgba(0,0,0,0.18)" stroke={contrast ? HC_MARK.halo : 'rgba(0,0,0,0.6)'} strokeWidth={r * 0.36} />
            <circle cx={end.x} cy={end.y} r={r} fill="none" stroke={ink} strokeWidth={r * 0.18} />
          </g>
        )}
        {natural ? <rect x={rail.x} y={rail.y} width={rail.w} height={rail.h} rx={14} fill="#183228" stroke={ink} strokeWidth={2} /> : <Rail {...rail} power={aim.power} contrast={contrast} />}
      </svg>
      <span className="aim-word" aria-hidden="true" style={{ left: pw(rail.x + rail.w / 2), top: railLabel, fontSize: `max(${(13 / width) * 100}cqw, 0.75rem)`, color: contrast ? '#ffffff' : '#f3ead0' }}>{pull ? feedback : natural ? '↑ Swipe' : 'Strength'}</span>
      <div className="aim-surface" data-play="" onPointerDown={down} onPointerMove={move} onPointerUp={up} onPointerCancel={cancel} onLostPointerCapture={cancel} />
      <div className="flick-modes" data-wide={!scene.narrow || undefined}>
        {['Precision', 'Natural Flick'].map((name, i) => (
          <button key={name} type="button" className="flick-mode" aria-pressed={natural === !!i}
            onClick={() => switchMode(!!i)}
            onPointerUp={e => {
              // Chrome can omit the click on the first tap after a fast swipe.
              if (e.pointerType === 'touch' && e.isPrimary && document.elementFromPoint(e.clientX, e.clientY) === e.currentTarget) switchMode(!!i);
            }}>{name}</button>
        ))}
      </div>
      <Slider name="Place on your line" value={Math.round(aim.from / 100)} min={-REACH / 100} max={REACH / 100} step={1} page={5} text={side(Math.round(aim.from / 100), '°').replace('straight ahead', 'the middle')} style={lie(left.x, bottom - 22, right.x - left.x, 44)} onChange={(n) => stepTo(n * 100)} onEnter={enter} />
      <Slider name="Aim" value={aim.angle / 100} min={-WIDEST / 100} max={WIDEST / 100} step={0.5} page={5} text={`${side(aim.angle / 100, '°')}${words && `: ${words}`}`} style={lie((end?.x ?? start.x) - 22, (end?.y ?? start.y - 60) - 22, 44, 44)} onChange={(n) => set({ angle: tenth(n * 100), power: strong })} onEnter={enter} />
      <Slider name="Strength" value={aim.power} min={0} max={POWER} step={1} page={10} text={`${aim.power}${words && `: ${words}`}`} style={lie(rail.x, rail.y, rail.w, rail.h)} onChange={(n) => set({ power: Math.round(n) })} onEnter={enter} />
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
