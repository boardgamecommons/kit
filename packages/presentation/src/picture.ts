// The final board as an image to share. It is painted again from the Scene it is given, never copied off the player's screen, so their
// own hand, names and pointer can't be in it. Loaded only when asked for.
import { arrange } from './arrange.ts';
import { image } from './images.ts';
import { isDarkSurface, paintSurface } from './materials.ts';
import { Motion } from './motion.ts';
import { makePaint, Paintings, type Paint, type TableArt } from './paint.ts';
import type { Label, Scene } from './scene.ts';
import { drawPath, drawPiece } from './still.ts';

/** How long a picture waits for a game's own images. One that never arrives is left out, as it is at the table. */
const IMAGE_WAIT_MS = 4000;
const WIDTH = 1200;
const FONT = 'system-ui, -apple-system, "Segoe UI", Roboto, sans-serif';
const font = (l: Label, size: number) => `${l.look === 'strong' ? 750 : l.look === 'badge' ? 700 : 400} ${size}px ${FONT}`;

/** `text`, or as much of it as fits `width` with an ellipsis. */
function fitted(g: CanvasRenderingContext2D, text: string, width: number): string {
  if (g.measureText(text).width <= width) return text;
  const letters = [...text];
  while (letters.length && g.measureText(`${letters.join('')}…`).width > width) letters.pop();
  return `${letters.join('')}…`;
}

function drawLabels(g: CanvasRenderingContext2D, scene: Scene, dark: boolean): void {
  const ems = (l: Label) => {
    g.font = font(l, 100);
    return g.measureText(l.text).width / 97 + (l.look === 'badge' ? 1.2 : 0);
  };
  const [ink, pill] = dark ? ['#f8f1e3', '#1b1510'] : ['#1d1712', '#fffaf0'];
  g.textBaseline = 'middle';
  for (const l of arrange(scene, scene.labels ?? [], 1, ems)) {
    g.font = font(l, l.size);
    g.textAlign = ({ start: 'left', middle: 'center', end: 'right' } as const)[l.align ?? 'middle'];
    const text = fitted(g, l.text, l.fit ?? Infinity);
    if (l.look === 'badge') {
      const [w, h] = [g.measureText(text).width + l.size * 1.2, l.size * 1.4];
      const left = { start: 0, middle: w / 2, end: w }[l.align ?? 'middle'];
      g.fillStyle = pill;
      g.beginPath();
      g.roundRect(l.x - left, l.y - h / 2, w, h, h / 2);
      g.fill();
    }
    g.fillStyle = l.colour ?? ink;
    g.fillText(text, l.x, l.y);
  }
}

/** Paints a Scene at rest, 1200 px wide, in the game's ordinary colours whatever the player's display settings are. */
export async function tablePicture<S extends Scene>(art: TableArt<S>, scene: S): Promise<Blob> {
  const scale = WIDTH / scene.width;
  const canvas = document.createElement('canvas');
  const until = performance.now() + IMAGE_WAIT_MS;
  for (;;) {
    let arrived = () => {};
    let missing = false;
    const next = new Promise<void>((resolve) => (arrived = resolve));
    const paint: Paint = {
      ...makePaint(false, scale, arrived, 1),
      image: (src) => {
        const img = image(src, arrived);
        missing ||= img === null;
        return img;
      },
    };
    const paintings = new Paintings(art, paint, scale);
    if (art.surface) paintSurface(canvas, art.surface, scene.width, scene.height, scale);
    else [canvas.width, canvas.height] = [WIDTH, Math.round(scene.height * scale)];
    const g = canvas.getContext('2d')!;
    g.setTransform(scale, 0, 0, scale, 0, 0);
    g.drawImage(paintings.board(scene), 0, 0, scene.width, scene.height);
    const motion = new Motion();
    motion.sync(scene, null, { move: false, drag: null, hover: null, height: (i) => art.height?.(i as S['items'][number]) ?? 1 });
    for (const p of motion.poses()) drawPiece(g, art, paintings, p, false);
    g.globalAlpha = 1;
    drawPath(g, scene);
    drawLabels(g, scene, !art.surface || isDarkSurface(art.surface));
    const left = until - performance.now();
    if (!missing || left <= 0) break;
    await Promise.race([next, new Promise((r) => setTimeout(r, left))]);
  }
  return new Promise((resolve, reject) => canvas.toBlob((b) => (b ? resolve(b) : reject(new Error('The board could not be drawn.'))), 'image/png'));
}
