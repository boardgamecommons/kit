// A leaning card for the PixiJS stage: its painting on a PerspectiveMesh, and the light that slides over it. Loaded with the stage, so neither is in
// the first download. A flat card is a plain sprite, which is sharper and costs less.
import { Mesh, MeshGeometry, PerspectiveMesh, Texture } from 'pixi.js';
import { corners, eyeFor, seen } from './lean.ts';
import type { Pose } from './motion.ts';

export const leaning = (p: Pose): boolean => p.lean !== undefined && (Math.abs(p.lean.x) > 0.05 || Math.abs(p.lean.y) > 0.05 || Boolean(p.flip));

export const cardMesh = (texture: Texture): PerspectiveMesh => new PerspectiveMesh({ texture, verticesX: 10, verticesY: 10 });

/** Puts a card's painting, `w` by `h` with its spill, at the angle of its pose. */
export function lay(mesh: PerspectiveMesh, p: Pose, w: number, h: number): void {
  mesh.setCorners(...corners(w, h, p.lean!.x, p.lean!.y + (p.flip ?? 0)));
}

const [COLS, ROWS] = [6, 8];
/** How far the light reaches, against the card's width. */
const REACH = 0.85;

/** The light's own picture: brightest in the middle and nothing at the edge, so a card is dark wherever the light does not reach. */
export function glow(): Texture {
  const c = document.createElement('canvas');
  c.width = c.height = 128;
  const g = c.getContext('2d')!;
  const fall = g.createRadialGradient(64, 64, 0, 64, 64, 62);
  fall.addColorStop(0, 'rgba(255, 246, 222, 1)');
  fall.addColorStop(0.35, 'rgba(255, 240, 205, 0.45)');
  fall.addColorStop(1, 'rgba(255, 236, 195, 0)');
  g.fillStyle = fall;
  g.fillRect(0, 0, 128, 128);
  return Texture.from(c, true);
}

/** The light on a card's face: a grid the shape of the card, whose texture slides under it. */
export function sheenMesh(texture: Texture): Mesh<MeshGeometry> {
  const indices: number[] = [];
  for (let r = 0; r < ROWS - 1; r++)
    for (let c = 0; c < COLS - 1; c++) {
      const i = r * COLS + c;
      indices.push(i, i + 1, i + COLS, i + 1, i + COLS + 1, i + COLS);
    }
  const points = COLS * ROWS * 2;
  const geometry = new MeshGeometry({ positions: new Float32Array(points), uvs: new Float32Array(points), indices: new Uint32Array(indices) });
  return new Mesh({ geometry, texture, blendMode: 'add' });
}

export function shine(mesh: Mesh<MeshGeometry>, p: Pose, w: number, h: number): void {
  const { positions, uvs } = mesh.geometry;
  const [sx, sy] = [(p.sheen!.x * w) / 2, (p.sheen!.y * h) / 2];
  const cut = w * 0.03;
  for (let r = 0, i = 0; r < ROWS; r++)
    for (let c = 0; c < COLS; c++, i += 2) {
      let [x, y] = [(c / (COLS - 1) - 0.5) * w, (r / (ROWS - 1) - 0.5) * h];
      // A card's corners are round.
      if ((c === 0 || c === COLS - 1) && (r === 0 || r === ROWS - 1)) [x, y] = [x - Math.sign(x) * cut, y - Math.sign(y) * cut];
      [uvs[i], uvs[i + 1]] = [x - sx, y - sy].map((d) => Math.max(0, Math.min(1, d / (w * REACH * 2) + 0.5)));
      [positions[i], positions[i + 1]] = seen(x, y, p.lean!.x, p.lean!.y + (p.flip ?? 0), eyeFor(h));
    }
  mesh.geometry.getBuffer('aPosition').update();
  mesh.geometry.getBuffer('aUV').update();
  mesh.alpha = p.sheen!.a * 0.15;
}
