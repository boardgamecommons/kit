// painted(art): one painting, both renderers. Spread it into mount():
//   mount({ model, ...painted(art), board: 'Hex board' })
import { useEffect, useRef, type ReactNode } from 'react';
import type { Drag } from './mirror.tsx';
import { Motion } from './motion.ts';
import { HAZE, makePaint, motionOff, motionSpeed, Paintings, SHADOW, softShadow, SPILL, spotIn, type TableArt } from './paint.ts';
import type { Pointer } from './pointer.ts';
import type { Scene } from './scene.ts';
import type { GameUi } from './table.tsx';

/** The Compatibility renderer: the same paintings and the same motion on a plain 2D canvas. It draws only while something moves. */
function PaintedCompat<S extends Scene>({ art, scene, drag, contrast, pointer }: { art: TableArt<S>; scene: S; drag: Drag; contrast: boolean; pointer?: Pointer }): ReactNode {
  const ref = useRef<HTMLCanvasElement>(null);
  const show = useRef<(scene: S, drag: Drag, contrast: boolean) => void>(() => {});
  useEffect(() => {
    const canvas = ref.current!;
    const g = canvas.getContext('2d')!;
    const motion = new Motion();
    let now: { scene: S; drag: Drag; contrast: boolean } | null = null;
    let prev: S | null = null;
    let paintings: Paintings<S> | null = null;
    let theme = '';
    let epoch = 0;
    let board: { key: string; canvas: HTMLCanvasElement } | null = null;
    let trail: { path: { x: number; y: number }[]; colour: string; width: number } | null = null;
    let timer = 0;
    let last = 0;

    const height = (i: Scene['items'][number]) => art.height?.(i as S['items'][number]) ?? 1;
    const frame = () => {
      if (!now || !paintings || !board) return;
      const { scene, contrast } = now;
      g.setTransform(paintings.pixels, 0, 0, paintings.pixels, 0, 0);
      g.clearRect(0, 0, scene.width, scene.height);
      g.drawImage(board.canvas, 0, 0, scene.width, scene.height);
      const soft = softShadow();
      const looks = new Set<string>();
      for (const p of motion.poses()) {
        const thick = height(p.item);
        const look = paintings.look(p);
        looks.add(look);
        g.save();
        g.translate(p.x, p.y);
        g.rotate((p.tilt * Math.PI) / 180);
        const near = p.scale * (1 + p.up / 420);
        const turn = Math.max(0.02, p.turn);
        g.globalAlpha = p.alpha;
        if (thick > 0 && !contrast) {
          const cut = art.cut?.(p.item as S['items'][number]);
          const spread = (cut ? HAZE : 5 + thick * 3) + p.up * 0.35;
          const [w, h] = [(p.item.w + spread * 2) * p.scale * Math.max(0.1, turn), (p.item.h + spread * 2) * p.scale];
          g.globalAlpha = (p.alpha * 0.62) / (1 + p.up / 44);
          const [x, y] = [thick * 0.8 - w / 2 + p.up * 0.22, 1.5 - h / 2 + thick * 1.6 + p.up * 0.5];
          if (cut) g.drawImage(paintings.cast(p.item, look, p.pointed), x, y, w, h);
          else nine(g, soft, x, y, w, h, Math.max(0.22, Math.min(0.6, Math.min(p.item.w, p.item.h) / 130)));
          g.globalAlpha = p.alpha;
        }
        const [w, h] = [(p.item.w + SPILL * 2) * near * turn, (p.item.h + SPILL * 2) * near];
        g.drawImage(paintings.piece(p.item, look, p.pointed), -w / 2, -p.up - h / 2, w, h);
        g.restore();
      }
      g.globalAlpha = 1;
      paintings.keep(looks);
      if (trail) {
        g.beginPath();
        for (const p of trail.path) g.lineTo(p.x, p.y);
        [g.lineCap, g.lineJoin, g.lineWidth, g.strokeStyle] = ['round', 'round', trail.width * 0.7, trail.colour];
        g.stroke();
      }
    };
    const beat = (t: number) => {
      timer = 0;
      motion.tick(Math.min(50, t - last) * motionSpeed());
      last = t;
      frame();
      wake();
    };
    const wake = () => {
      if (!motion.busy || timer) return;
      last = performance.now();
      timer = requestAnimationFrame(beat);
    };
    const update = () => {
      if (!now) return;
      const { scene, drag, contrast } = now;
      const box = canvas.getBoundingClientRect();
      if (!box.width) return;
      const pixels = (box.width / scene.width) * Math.min(devicePixelRatio, 2);
      const paint = makePaint(contrast, pixels, repaint);
      const t = `${epoch}|${contrast}|${paint.dark}|${paint.textScale}|${pixels.toFixed(3)}`;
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
      motion.sync(scene, before, { move: !motionOff(), drag, hover: pointer?.id ?? null, height });
      if (before && (before.width !== scene.width || before.height !== scene.height)) trail = null;
      if (before && before !== scene)
        art.moments?.(scene, before, {
          burst: () => {},
          ring: () => {},
          rise: () => {},
          trace: (path, { colour = '#ffe2a0', width = 9 } = {}) => {
            trail = { path: path.map((s) => spotIn(scene, s)).filter((p) => p !== null), colour, width };
          },
        });
      frame();
      wake();
    };
    const repaint = () => {
      epoch++;
      update();
    };
    show.current = (scene, drag, contrast) => {
      now = { scene, drag, contrast };
      update();
    };
    const size = new ResizeObserver(update);
    size.observe(canvas);
    const off = pointer?.listen(update);
    const scheme = matchMedia('(prefers-color-scheme: dark)');
    scheme.addEventListener('change', update);
    window.addEventListener('bgc:settings', update);
    return () => {
      size.disconnect();
      off?.();
      scheme.removeEventListener('change', update);
      window.removeEventListener('bgc:settings', update);
      cancelAnimationFrame(timer);
    };
  }, [art]);
  useEffect(() => show.current(scene, drag, contrast), [scene, drag, contrast]);
  return <canvas ref={ref} className="stage-svg stage-paint" aria-hidden="true" />;
}

/** Draws `src` stretched to a box with its corners kept at `k` scale. */
function nine(g: CanvasRenderingContext2D, src: HTMLCanvasElement, x: number, y: number, w: number, h: number, k: number): void {
  const s = SHADOW.slice;
  const mid = SHADOW.size - s * 2;
  const c = Math.min(s * k, w / 2, h / 2);
  const cols = [[0, s, x, c], [s, mid, x + c, w - 2 * c], [s + mid, s, x + w - c, c]];
  const rows = [[0, s, y, c], [s, mid, y + c, h - 2 * c], [s + mid, s, y + h - c, c]];
  for (const [sx, sw, dx, dw] of cols) for (const [sy, sh, dy, dh] of rows) if (dw > 0 && dh > 0) g.drawImage(src, sx, sy, sw, sh, dx, dy, dw, dh);
}

/** Both renderers and the table's surface, from one painting. */
export function painted<S extends Scene>(art: TableArt<S>): Pick<GameUi<S>, 'stage' | 'Compat' | 'surface'> {
  return {
    surface: art.surface,
    stage: async () => ({ draw: (await import('./painted-stage.ts')).paintedDraw(art) }),
    Compat: (props) => <PaintedCompat art={art} {...props} />,
  };
}
