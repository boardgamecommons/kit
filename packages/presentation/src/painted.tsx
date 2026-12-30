// painted(art): one painting, both renderers. Spread it into mount():
//   mount({ model, ...painted(art), board: 'Hex board' })
import { useEffect, useRef, type ReactNode } from 'react';
import type { Drag } from './hand.ts';
import type { Aim } from './mirror.tsx';
import { isMuted } from './sound.ts';
import { touchdown } from './feel.ts';
import { surfaceColour } from './materials.ts';
import { Motion, type Pose, type SyncOptions } from './motion.ts';
import { explained, litKey, makePaint, Paintings, SPILL, type Lit, type TableArt } from './paint.ts';
import { motionOff, motionSpeed, onRefused, onSkip } from './motion-setting.ts';
import type { Pointer } from './pointer.ts';
import type { Scene } from './scene.ts';
import { QUAKE, type Quake } from './shake.ts';
import { drawPath, drawPiece } from './still.ts';
import type { GameUi } from './table.tsx';
import { readTextScale } from './text-scale.ts';

/** The Compatibility renderer: the same paintings and the same motion on a plain 2D canvas. It draws only while something moves. */
function PaintedCompat<S extends Scene>({ art, scene, drag, contrast, pointer, textScale = readTextScale() }: { art: TableArt<S>; scene: S; drag: Drag; contrast: boolean; pointer?: Pointer; textScale?: number }): ReactNode {
  const ref = useRef<HTMLCanvasElement>(null);
  const show = useRef<(scene: S, drag: Drag, contrast: boolean, textScale: number) => void>(() => {});
  useEffect(() => {
    const canvas = ref.current!;
    const g = canvas.getContext('2d')!;
    const motion = new Motion();
    let now: { scene: S; drag: Drag; contrast: boolean; textScale: number } | null = null;
    let prev: S | null = null;
    let paintings: Paintings<S> | null = null;
    let theme = '';
    let epoch = 0;
    let board: { key: string; canvas: HTMLCanvasElement } | null = null;
    let lit: { key: string; at: Lit | null } = { key: '', at: null };
    let timer = 0;
    let last = 0;

    const height = (i: Scene['items'][number]) => art.height?.(i as S['items'][number]) ?? 1;
    const frame = () => {
      if (now) touchdown(motion.landings, now.scene.width);
      if (!now || !paintings || !board) return;
      const { scene, contrast } = now;
      g.setTransform(paintings.pixels, 0, 0, paintings.pixels, 0, 0);
      g.clearRect(0, 0, scene.width, scene.height);
      g.drawImage(board.canvas, 0, 0, scene.width, scene.height);
      const looks = new Set<string>();
      for (const p of motion.poses()) looks.add(drawPiece(g, art, paintings, p, contrast));
      g.globalAlpha = 1;
      paintings.keep(looks);
      const item = explained(scene, pointer?.id ?? null);
      const key = item ? `${litKey(scene, item)}|${theme}` : '';
      if (key !== lit.key) lit = { key, at: item && paintings.preview(now.scene, item) };
      if (lit.at) g.drawImage(lit.at.canvas, lit.at.x, lit.at.y, lit.at.w, lit.at.h);
      drawPath(g, scene);
    };
    const beat = (t: number) => {
      timer = 0;
      motion.tick(Math.max(0, Math.min(100, t - last)) * motionSpeed());
      last = t;
      frame();
      // From one frame to the next, so the time painting takes counts too. Otherwise a slow device would play everything in slow motion.
      if (motion.busy) timer = requestAnimationFrame(beat);
    };
    const wake = () => {
      if (!motion.busy || timer) return;
      last = performance.now();
      timer = requestAnimationFrame(beat);
    };
    const update = () => {
      if (!now) return;
      const { scene, drag, contrast, textScale } = now;
      const box = canvas.getBoundingClientRect();
      if (!box.width) return;
      const pixels = (box.width / scene.width) * Math.min(devicePixelRatio, 2);
      const paint = makePaint(contrast, pixels, repaint, textScale);
      const t = `${epoch}|${contrast}|${paint.dark}|${paint.textScale}|${pixels.toFixed(3)}|${scene.width}x${scene.height}`;
      if (t !== theme) {
        theme = t;
        paintings = new Paintings(art, paint, pixels);
        board = null;
        canvas.width = Math.round(scene.width * pixels);
        canvas.height = Math.round(scene.height * pixels);
      }
      const key = `${scene.width}x${scene.height}|${art.boardKey?.(scene) ?? ''}`;
      if (board?.key !== key) board = { key, canvas: paintings!.board(scene) };
      const before = prev;
      prev = scene;
      motion.sync(scene, before, { muted: isMuted(), move: !motionOff(), drag, hover: pointer?.id ?? null, height, card: art.card, reverse: art.reverse } as SyncOptions);
      frame();
      wake();
    };
    let repainting = 0;
    // Pictures arrive in bursts; one new painting covers them all.
    const repaint = () => {
      repainting ||= requestAnimationFrame(() => {
        repainting = 0;
        epoch++;
        update();
      });
    };
    show.current = (scene, drag, contrast, textScale) => {
      now = { scene, drag, contrast, textScale };
      update();
    };
    const size = new ResizeObserver(update);
    size.observe(canvas);
    const off = pointer?.listen(update);
    const scheme = matchMedia('(prefers-color-scheme: dark)');
    scheme.addEventListener('change', update);
    window.addEventListener('bgc:settings', update);
    const shake = (e: Event) => {
      motion.shake((e as CustomEvent<Quake>).detail);
      wake();
    };
    window.addEventListener(QUAKE, shake);
    const stir = (f: () => void) => () => {
      f();
      frame();
      wake();
    };
    const offs = art.card
      ? [pointer?.follow((finger) => stir(() => motion.reach(finger))()), onRefused((id) => stir(() => motion.refuse(id))()), onSkip(stir(() => motion.finish()))]
      : [];
    return () => {
      for (const f of offs) f?.();
      size.disconnect();
      off?.();
      scheme.removeEventListener('change', update);
      window.removeEventListener('bgc:settings', update);
      window.removeEventListener(QUAKE, shake);
      cancelAnimationFrame(timer);
      cancelAnimationFrame(repainting);
    };
  }, [art]);
  useEffect(() => show.current(scene, drag, contrast, textScale), [scene, drag, contrast, textScale]);
  return <canvas ref={ref} className="stage-svg stage-paint" aria-hidden="true" />;
}

const LENS = { size: 156, zoom: 2.5 };

/** The aim lens: the part of the table under a finger, enlarged above it, with what lifting would choose. */
function Lens<S extends Scene>({ art, scene, aim, contrast, textScale = readTextScale() }: { art: TableArt<S>; scene: S; aim: Aim; contrast: boolean; textScale?: number }): ReactNode {
  const ref = useRef<HTMLCanvasElement>(null);
  const kept = useRef<{ key: string; paintings: Paintings<S>; board: HTMLCanvasElement } | null>(null);
  const item = scene.items.find((i) => i.id === aim.id);
  useEffect(() => {
    const canvas = ref.current!;
    const unit = aim.width / scene.width;
    const dpr = Math.min(devicePixelRatio, 2);
    const paint = makePaint(contrast, unit * LENS.zoom * dpr, () => {}, textScale);
    const key = `${contrast}|${paint.dark}|${paint.textScale}|${paint.scale.toFixed(3)}|${art.boardKey?.(scene) ?? ''}`;
    if (kept.current?.key !== key) {
      const paintings = new Paintings(art, paint, paint.scale);
      kept.current = { key, paintings, board: paintings.board(scene) };
    }
    const { paintings, board } = kept.current;
    canvas.width = canvas.height = LENS.size * dpr;
    const g = canvas.getContext('2d')!;
    g.fillStyle = art.surface && !contrast ? surfaceColour(art.surface) : paint.dark ? '#000000' : '#ffffff';
    g.fillRect(0, 0, canvas.width, canvas.height);
    if (!item) return;
    const [cx, cy] = [item.x + item.w / 2, item.y + item.h / 2];
    g.translate(canvas.width / 2, canvas.height / 2);
    g.scale(paint.scale, paint.scale);
    g.translate(-cx, -cy);
    g.drawImage(board, 0, 0, scene.width, scene.height);
    const reach = LENS.size / unit / LENS.zoom / 2 + SPILL;
    for (const i of scene.items) {
      const [x, y] = [i.x + i.w / 2, i.y + i.h / 2];
      if (Math.abs(x - cx) > reach + i.w / 2 || Math.abs(y - cy) > reach + i.h / 2) continue;
      const pose = { item: i, pointed: i.id === aim.id && i.moveIndex !== undefined } as Pose;
      g.drawImage(paintings.piece(i, paintings.look(pose), pose.pointed), i.x - SPILL, i.y - SPILL, i.w + SPILL * 2, i.h + SPILL * 2);
    }
    const lit = item.preview && paintings.preview(scene, item);
    if (lit) g.drawImage(lit.canvas, lit.x, lit.y, lit.w, lit.h);
  }, [art, scene, aim, item, contrast, textScale]);
  // Above the finger; beside it near the top edge, where above would leave the frame.
  const above = aim.y > LENS.size * 0.75;
  const half = LENS.size / 2;
  const left = above ? Math.min(aim.width - half + 8, Math.max(half - 8, aim.x)) : aim.x < aim.width / 2 ? aim.x + LENS.size * 0.85 : aim.x - LENS.size * 0.85;
  return (
    <div className="lens" aria-hidden="true" style={{ left, top: above ? aim.y - LENS.size * 0.82 : Math.max(half - 40, aim.y), width: LENS.size, height: LENS.size }}>
      <canvas ref={ref} />
      {item?.short && <b>{item.short}</b>}
    </div>
  );
}

/** Both renderers and the table's surface, from one painting. */
export function painted<S extends Scene>(art: TableArt<S>): Pick<GameUi<S>, 'stage' | 'Compat' | 'Lens' | 'surface' | 'cards' | 'picture'> {
  return {
    surface: art.surface,
    cards: art.card !== undefined,
    stage: async () => ({ draw: (await import('./painted-stage.ts')).paintedDraw(art) }),
    Compat: (props) => <PaintedCompat art={art} {...props} />,
    Lens: (props) => <Lens art={art} {...props} />,
    picture: async (scene) => (await import('./picture.ts')).tablePicture(art, scene),
  };
}
