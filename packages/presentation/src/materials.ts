// Procedural table materials: felt, wood, slate, linen, stone and paper, made in code from seeded noise. No image files, so
// nothing to license, download or load under the frame's CSP, and the same tile serves the page behind the stage
// (a plain 2D canvas, so Compatibility has it too) and the pieces a game paints (Paint.material).
export type Material = 'felt' | 'walnut' | 'oak' | 'slate' | 'linen' | 'stone' | 'paper';

/** The table a game sits on. `tint` recolours the material; the grain and light stay. */
export interface Surface {
  material: Material;
  tint?: string;
}

/** Each material's natural colour and whether text on it should be light. */
const BASE: Record<Material, string> = { felt: '#1f5c43', walnut: '#4a2f20', oak: '#b98a56', slate: '#262c33', linen: '#d9cfba', stone: '#a9a195', paper: '#f3ead6' };
const TILE = 512;

type Rgb = [number, number, number];
const rgb = (hex: string): Rgb => {
  const h = hex.replace('#', '');
  const f = h.length === 3 ? [...h].map((c) => c + c).join('') : h;
  return [0, 2, 4].map((i) => parseInt(f.slice(i, i + 2), 16)) as Rgb;
};

/** The flat colour a surface reads as: the page behind it, and what text contrast is measured against. */
export const surfaceColour = (s: Surface): string => s.tint ?? BASE[s.material];
/** True when a surface wants light text. */
export const isDarkSurface = (s: Surface): boolean => {
  const [r, g, b] = rgb(surfaceColour(s)).map((v) => (v / 255) ** 2.2);
  return 0.2126 * r + 0.7152 * g + 0.0722 * b < 0.18;
};

/** Repeating value noise: `px` by `py` lattice cells across one tile, so its edges always meet. */
function noise(seed: number): (x: number, y: number, px: number, py: number) => number {
  const at = (i: number, j: number) => {
    let h = Math.imul(i + 374761393, 668265263) ^ Math.imul(j + 1274126177, 2246822519) ^ Math.imul(seed, 3266489917);
    h = Math.imul(h ^ (h >>> 13), 1274126177);
    return ((h ^ (h >>> 16)) >>> 0) / 4294967295;
  };
  return (x, y, px, py) => {
    const fx = (x / TILE) * px;
    const fy = (y / TILE) * py;
    const i = Math.floor(fx);
    const j = Math.floor(fy);
    const u = (fx - i) ** 2 * (3 - 2 * (fx - i));
    const v = (fy - j) ** 2 * (3 - 2 * (fy - j));
    const [i1, j1] = [(i + 1) % px, (j + 1) % py];
    const top = at(i, j) + (at(i1, j) - at(i, j)) * u;
    const low = at(i, j1) + (at(i1, j1) - at(i, j1)) * u;
    return top + (low - top) * v;
  };
}

/** Brightness of each material at a point, around 1. */
function shader(material: Material): (x: number, y: number) => number {
  const n = noise(7);
  const grain = noise(19);
  const fine = (x: number, y: number) => grain(x, y, TILE, TILE) - 0.5;
  switch (material) {
    case 'felt':
      // Short crossed fibres over soft clumps.
      return (x, y) => 1 + fine(x, y) * 0.16 + (n(x, y, 256, 64) - 0.5) * 0.1 + (n(x, y, 64, 256) - 0.5) * 0.1 + (n(x, y, 9, 9) - 0.5) * 0.08;
    case 'walnut':
    case 'oak': {
      // Rings stretched along the board and pushed about by slow noise, with dark pores.
      const deep = material === 'walnut' ? 0.3 : 0.16;
      return (x, y) => {
        const warp = n(x, y, 3, 8) * 5 + n(x, y, 6, 24) * 1.2;
        const ring = 0.5 + 0.5 * Math.sin((y / TILE) * Math.PI * 2 * 7 + warp * Math.PI);
        const pore = Math.max(0, grain(x, y, 28, 340) - 0.72) * 1.1;
        return 1 + (ring - 0.5) * deep + (n(x, y, 10, 160) - 0.5) * 0.18 - pore + fine(x, y) * 0.04;
      };
    }
    case 'slate':
      return (x, y) => 1 + (n(x, y, 5, 9) - 0.5) * 0.26 + (n(x, y, 22, 60) - 0.5) * 0.14 + fine(x, y) * 0.12;
    case 'linen':
      return (x, y) => 1 + (Math.sin((x / TILE) * Math.PI * 2 * 128) * (0.4 + n(x, y, 12, 128)) + Math.sin((y / TILE) * Math.PI * 2 * 128) * (0.4 + n(x, y, 128, 12))) * 0.035 + (n(x, y, 6, 6) - 0.5) * 0.06 + fine(x, y) * 0.05;
    case 'stone':
      return (x, y) => 1 + (n(x, y, 4, 7) - 0.5) * 0.05 + (n(x, y, 20, 34) - 0.5) * 0.05 + (n(x, y, 150, 150) - 0.5) * 0.09 + fine(x, y) * 0.07 - Math.max(0, grain(x, y, 110, 110) - 0.9) * 0.9;
    case 'paper':
      return (x, y) => 1 + (n(x, y, 5, 5) - 0.5) * 0.05 + (n(x, y, 90, 40) - 0.5) * 0.04 + fine(x, y) * 0.035
        + (Math.sin(x * Math.PI / 2) + Math.sin(y * Math.PI / 2)) * 0.009;
  }
}

const tiles = new Map<string, HTMLCanvasElement>();

/** One repeating 512 px tile of a surface. Made once per surface, then reused. */
export function materialTile(s: Surface): HTMLCanvasElement {
  const colour = surfaceColour(s);
  const key = `${s.material}:${colour}`;
  let tile = tiles.get(key);
  if (tile) return tile;
  tile = document.createElement('canvas');
  tile.width = tile.height = TILE;
  const g = tile.getContext('2d')!;
  const img = g.createImageData(TILE, TILE);
  const [r, gr, b] = rgb(colour);
  const light = shader(s.material);
  for (let y = 0, i = 0; y < TILE; y++)
    for (let x = 0; x < TILE; x++, i += 4) {
      const k = light(x, y);
      img.data[i] = r * k;
      img.data[i + 1] = gr * k;
      img.data[i + 2] = b * k;
      img.data[i + 3] = 255;
    }
  g.putImageData(img, 0, 0);
  tiles.set(key, tile);
  return tile;
}

/** Paints the whole table: the material, a warm lamp over the middle and a falloff to the edges. */
export function paintSurface(canvas: HTMLCanvasElement, s: Surface, width: number, height: number, dpr: number): void {
  canvas.width = Math.max(1, Math.round(width * dpr));
  canvas.height = Math.max(1, Math.round(height * dpr));
  const g = canvas.getContext('2d')!;
  g.scale(dpr, dpr);
  g.fillStyle = g.createPattern(materialTile(s), 'repeat')!;
  g.fillRect(0, 0, width, height);
  const dark = isDarkSurface(s);
  const reach = Math.hypot(width, height) / 2;
  const lamp = g.createRadialGradient(width / 2, height * 0.4, 0, width / 2, height * 0.4, reach);
  lamp.addColorStop(0, `rgba(255, 236, 200, ${dark ? 0.2 : 0.28})`);
  lamp.addColorStop(0.45, 'rgba(255, 236, 200, 0.05)');
  lamp.addColorStop(1, 'rgba(255, 236, 200, 0)');
  g.fillStyle = lamp;
  g.fillRect(0, 0, width, height);
  const edge = g.createRadialGradient(width / 2, height * 0.45, reach * 0.42, width / 2, height * 0.5, reach * 1.05);
  edge.addColorStop(0, 'rgba(8, 6, 4, 0)');
  edge.addColorStop(1, `rgba(8, 6, 4, ${dark ? 0.62 : 0.3})`);
  g.fillStyle = edge;
  g.fillRect(0, 0, width, height);
}
