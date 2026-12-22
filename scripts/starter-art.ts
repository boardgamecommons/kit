// Paints the twelve pictures of the cards starter: node scripts/starter-art.ts. Made in code, so they are ours to give away (CC0-1.0).
import { writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { browser, root } from '../checks/lib.ts';

const [W, H] = [440, 400];

/** Runs in the page: paints picture `n` (1 to 12) and returns it as a PNG data URL. */
function paint([n, W, H]: number[]): string {
  const c = document.createElement('canvas');
  [c.width, c.height] = [W, H];
  const g = c.getContext('2d')!;
  let seed = n * 7919;
  const rnd = () => ((seed = (seed * 48271) % 2147483647) / 2147483647);
  const suit = Math.floor((n - 1) / 4);
  const rank = (n - 1) % 4;
  const sky = [
    [['#2a0f1f', '#7c1f2b', '#f08a3c'], ['#1c1020', '#5b1d2e', '#d9632f'], ['#320d14', '#a62a1c', '#ffb347'], ['#1d0b22', '#8c1f3b', '#ffc65a']],
    [['#0f2a44', '#2f7fa3', '#cfeadf'], ['#0d2340', '#246a96', '#9fd6d9'], ['#0a1a33', '#1d4f7d', '#7fb8c9'], ['#07111f', '#123a52', '#4d8f8f']],
    [['#4d87a8', '#a9d2c8', '#f7ecc4'], ['#3f6f86', '#9bbf9f', '#f2dca0'], ['#26384a', '#5b7c78', '#c4cfa6'], ['#141a2e', '#33415c', '#7d8c7a']],
  ][suit][rank];
  const fill = g.createLinearGradient(0, 0, 0, H);
  sky.forEach((s, i) => fill.addColorStop(i / 2, s));
  g.fillStyle = fill;
  g.fillRect(0, 0, W, H);
  const glow = (x: number, y: number, r: number, colour: string, a = 1) => {
    const d = g.createRadialGradient(x, y, 0, x, y, r);
    d.addColorStop(0, colour);
    d.addColorStop(1, `${colour}00`);
    g.save();
    g.globalAlpha = a;
    g.fillStyle = d;
    g.fillRect(x - r, y - r, r * 2, r * 2);
    g.restore();
  };
  /** A band of hills or water from height `y` down. */
  const ridge = (y: number, rough: number, colour: string, step = 22) => {
    g.beginPath();
    g.moveTo(-10, H + 10);
    let [px, py] = [-10, y + (rnd() - 0.5) * rough];
    g.lineTo(px, py);
    for (let x = step; x <= W + step * 2; x += step) {
      const ny = y + (rnd() - 0.5) * rough;
      g.quadraticCurveTo(px, py, (px + x) / 2, (py + ny) / 2);
      [px, py] = [x, ny];
    }
    g.lineTo(W + 60, H + 10);
    g.closePath();
    g.fillStyle = colour;
    g.fill();
  };
  const blob = (pts: number[], colour: string | CanvasGradient) => {
    g.beginPath();
    g.moveTo(pts[0], pts[1]);
    for (let i = 2; i < pts.length; i += 6) g.bezierCurveTo(pts[i], pts[i + 1], pts[i + 2], pts[i + 3], pts[i + 4], pts[i + 5]);
    g.closePath();
    g.fillStyle = colour;
    g.fill();
  };
  const flame = (x: number, y: number, s: number) => {
    glow(x, y - s * 0.6, s * 1.7, '#ff9a3c', 0.55);
    for (const [k, colour] of [[1, '#c7361c'], [0.74, '#f0742a'], [0.5, '#ffb43f'], [0.27, '#fff0b8']] as const) {
      const q = s * k;
      blob([x, y - q * 1.75, x + q * 0.1, y - q * 1.2, x + q * 0.85, y - q * 0.95, x + q * 0.58, y - q * 0.2, x + q * 0.42, y + q * 0.12, x - q * 0.42, y + q * 0.12, x - q * 0.58, y - q * 0.2, x - q * 0.8, y - q * 0.85, x - q * 0.18, y - q * 0.9, x, y - q * 1.75], colour);
    }
  };
  const sparks = (count: number, x0: number, x1: number, y0: number, y1: number, colour = '#ffd98a') => {
    for (let i = 0; i < count; i++) {
      const [x, y, r] = [x0 + rnd() * (x1 - x0), y0 + rnd() * (y1 - y0), 0.8 + rnd() * 2.4];
      glow(x, y, r * 4, colour, 0.5);
      g.beginPath();
      g.arc(x, y, r, 0, 7);
      g.fillStyle = '#fff3cf';
      g.fill();
    }
  };
  const mid = W / 2;

  if (suit === 0) {
    if (rank === 0) {
      ridge(300, 46, '#4a1420');
      ridge(338, 30, '#2a0c16');
      glow(mid, 318, 160, '#ff9a3c', 0.65);
      g.lineCap = 'round';
      for (const [a, b, d, e] of [[-52, 350, 40, 326], [52, 350, -40, 326], [-20, 356, 26, 320]]) {
        [g.lineWidth, g.strokeStyle] = [15, '#160709'];
        g.beginPath();
        g.moveTo(mid + a, b);
        g.lineTo(mid + d, e);
        g.stroke();
      }
      flame(mid, 326, 34);
      sparks(20, mid - 80, mid + 90, 70, 290);
    } else if (rank === 1) {
      for (const [x, k] of [[60, 0.5], [W - 60, 0.5]]) g.save(), (g.globalAlpha = 0.6), flame(x, 215, 38 * k * 2 * 0.6), g.restore(), (g.fillStyle = '#1a0a10'), g.fillRect(x - 5, 212, 10, 200);
      glow(mid, 170, 230, '#ff9a3c', 0.55);
      blob([mid - 17, 226, mid - 13, 300, mid - 10, 350, mid - 9, 420, mid - 3, 420, mid + 3, 420, mid + 9, 420, mid + 10, 350, mid + 13, 300, mid + 17, 226], '#3a1b12');
      for (const y of [236, 254, 272]) (g.fillStyle = '#c98a3a'), g.fillRect(mid - 17, y, 34, 7);
      blob([mid - 40, 200, mid - 30, 240, mid - 15, 240, mid, 240, mid + 15, 240, mid + 30, 240, mid + 40, 200], '#1a0a10');
      flame(mid, 212, 84);
      sparks(12, mid - 90, mid + 90, 20, 120);
    } else if (rank === 2) {
      glow(mid, 270, 330, '#ffcf6a', 0.6);
      ridge(230, 60, '#8c2a1c');
      for (let i = 0; i < 9; i++) flame(20 + i * 52 + rnd() * 18, 292 + rnd() * 22, 34 + rnd() * 40);
      ridge(318, 26, '#3a0e12');
      for (let i = 0; i < 11; i++) {
        const [x, h] = [i * 44 + rnd() * 20, 60 + rnd() * 60];
        blob([x - 15, 350, x - 6, 330 - h * 0.4, x - 3, 330 - h * 0.7, x, 336 - h, x + 3, 330 - h * 0.7, x + 6, 330 - h * 0.4, x + 15, 350], '#1d080c');
      }
      ridge(356, 16, '#1d080c');
      sparks(26, 0, W, 20, 230);
    } else {
      glow(mid, 165, 220, '#ffdf8a', 0.9);
      const wing = (dir: number) => {
        for (let i = 0; i < 9; i++) {
          const a = -1.35 + i * 0.24;
          const l = 205 - i * 13;
          const [tx, ty] = [mid + dir * Math.cos(a) * l, 205 + Math.sin(a) * l];
          const [nx, ny] = [-Math.sin(a) * 22, Math.cos(a) * 22];
          blob([mid + dir * 14, 200, mid + dir * (14 + Math.cos(a) * l * 0.5 - nx), 200 + Math.sin(a) * l * 0.5 - ny, tx - dir * nx, ty - ny * 0.4, tx, ty, mid + dir * (Math.cos(a) * l * 0.6 + nx), 205 + Math.sin(a) * l * 0.6 + ny, mid + dir * 30, 225, mid + dir * 14, 200], ['#7c1420', '#a6231c', '#c93a1e', '#e2571f', '#ee7426', '#f58f30', '#fba93e', '#ffc257', '#ffd980'][i]);
        }
      };
      wing(-1);
      wing(1);
      for (const [dx, l, colour] of [[-34, 150, '#c93a1e'], [34, 150, '#c93a1e'], [-16, 175, '#f07428'], [16, 175, '#f07428'], [0, 195, '#ffb845']] as const)
        blob([mid - 7, 240, mid - 14 + dx * 0.6, 290, mid + dx - 14, 240 + l * 0.7, mid + dx * 1.8, 230 + l, mid + dx + 12, 240 + l * 0.6, mid + 12 + dx * 0.4, 290, mid + 7, 240], colour);
      blob([mid, 118, mid + 26, 130, mid + 34, 200, mid + 10, 262, mid + 4, 270, mid - 4, 270, mid - 10, 262, mid - 34, 200, mid - 26, 130, mid, 118], '#ffb845');
      blob([mid, 84, mid + 19, 88, mid + 20, 122, mid + 6, 134, mid, 138, mid - 6, 134, mid - 14, 124, mid - 20, 112, mid - 18, 88, mid, 84], '#ffd980');
      blob([mid - 13, 102, mid - 26, 104, mid - 34, 110, mid - 38, 118, mid - 28, 117, mid - 18, 118, mid - 12, 116], '#7c1420');
      for (const a of [-0.5, 0, 0.5]) blob([mid, 88, mid + a * 20 - 4, 76, mid + a * 30 - 4, 62, mid + a * 46 + 8, 50, mid + a * 34 + 6, 66, mid + a * 20 + 6, 78, mid + 4, 90], '#f07428');
      g.beginPath();
      g.arc(mid - 7, 106, 3, 0, 7);
      g.fillStyle = '#2a0c16';
      g.fill();
      sparks(24, 10, W - 10, 200, 390);
    }
  } else if (suit === 1) {
    const water = (y: number, colour: string, crest = 0.5) => {
      ridge(y, 14, colour, 34);
      g.strokeStyle = `rgba(230, 250, 245, ${crest})`;
      for (let i = 0; i < 12; i++) {
        const [x, dy, l] = [rnd() * W, 8 + rnd() * 34, 14 + rnd() * 42];
        g.lineWidth = 1 + rnd() * 2;
        g.beginPath();
        g.moveTo(x, y + dy);
        g.quadraticCurveTo(x + l / 2, y + dy - 5, x + l, y + dy);
        g.stroke();
      }
    };
    const wave = (x: number, y: number, s: number, colours: string[]) => {
      colours.forEach((colour, i) => {
        const o = i * s * 0.075;
        blob([x - s * 1.7, y + s * 0.6, x - s * 1.1, y + s * 0.5 + o, x - s * 0.8, y - s * 0.7 + o, x + s * 0.1, y - s * 0.72 + o, x + s * 0.75 - o, y - s * 0.7 + o, x + s * 0.95 - o, y - s * 0.1, x + s * 0.55, y + s * 0.02, x + s * 0.72 - o, y - s * 0.3, x + s * 0.2, y - s * 0.42 + o, x + s * 0.05, y - s * 0.08 + o, x - s * 0.02, y + s * 0.3, x + s * 0.5, y + s * 0.55, x + s * 1.9, y + s * 0.6], colour);
      });
      g.fillStyle = '#f3fbf4';
      for (let i = 0; i < 26; i++) {
        const a = -2.3 + (i / 26) * 2.9;
        g.beginPath();
        g.arc(x + s * 0.12 + Math.cos(a) * s * 0.7 + (rnd() - 0.5) * s * 0.1, y - s * 0.18 + Math.sin(a) * s * 0.55 + (rnd() - 0.5) * s * 0.1, s * (0.025 + rnd() * 0.05), 0, 7);
        g.fill();
      }
    };
    if (rank === 0) {
      glow(mid, 120, 130, '#fff7d8', 0.8);
      g.beginPath();
      g.arc(mid, 120, 40, 0, 7);
      g.fillStyle = '#fff9e6';
      g.fill();
      ridge(196, 26, '#5fa3ad');
      ridge(214, 14, '#3d8499');
      water(228, '#2a6f8c', 0.25);
      for (let i = 0; i < 6; i++) {
        g.beginPath();
        g.ellipse(mid, 310, 26 + i * 34, 7 + i * 10, 0, 0, 7);
        [g.lineWidth, g.strokeStyle] = [4.5 - i * 0.55, `rgba(235, 252, 246, ${0.95 - i * 0.14})`];
        g.stroke();
      }
      blob([mid, 236, mid + 6, 252, mid + 15, 262, mid + 15, 274, mid + 15, 292, mid - 15, 292, mid - 15, 274, mid - 15, 262, mid - 6, 252, mid, 236], '#eafaf4');
    } else if (rank === 1) {
      glow(330, 90, 110, '#eafaf0', 0.6);
      water(236, '#2f7c9c', 0.3);
      wave(mid - 10, 270, 150, ['#123f63', '#1c5e86', '#2f86a6', '#64b3bb']);
      water(338, '#123f63', 0.5);
    } else if (rank === 2) {
      water(180, '#1c4a70', 0.3);
      wave(120, 220, 120, ['#12395a', '#1d5a80', '#2f7f9d']);
      wave(300, 268, 185, ['#0b2745', '#144a70', '#21709a', '#53a5b6']);
      blob([64, 300, 84, 320, 130, 322, 158, 300, 150, 334, 128, 338, 108, 338, 90, 338, 72, 330, 64, 300], '#1b1016');
      blob([110, 300, 110, 270, 108, 240, 106, 218, 136, 236, 148, 262, 150, 294, 136, 292, 122, 294, 110, 300], '#f4ead0');
      water(336, '#0b2745', 0.6);
    } else {
      glow(mid, 150, 200, '#8fd0c0', 0.5);
      const arm = (x: number, lean: number, h: number, curl: number, t: number, colour: string) => {
        const pts: [number, number][] = [];
        for (let i = 0; i <= 40; i++) {
          const k = i / 40;
          const a = -Math.PI / 2 + lean * k + curl * Math.max(0, k - 0.45) ** 1.6 * 5;
          const last = pts.at(-1) ?? [x, 372];
          pts.push([last[0] + Math.cos(a) * (h / 40), last[1] + Math.sin(a) * (h / 40)]);
        }
        g.lineCap = 'round';
        pts.forEach(([px, py], i) => {
          if (!i) return;
          [g.lineWidth, g.strokeStyle] = [t * (1 - i / 44), colour];
          g.beginPath();
          g.moveTo(...pts[i - 1]);
          g.lineTo(px, py);
          g.stroke();
        });
        g.fillStyle = '#e3a08f';
        for (let i = 4; i < 38; i += 3) {
          const [dx, dy] = [pts[i][0] - pts[i - 1][0], pts[i][1] - pts[i - 1][1]];
          const l = Math.hypot(dx, dy) || 1;
          const o = t * (1 - i / 44) * 0.27 * Math.sign(curl);
          g.beginPath();
          g.arc(pts[i][0] - (dy / l) * o, pts[i][1] + (dx / l) * o, t * (1 - i / 44) * 0.15, 0, 7);
          g.fill();
        }
      };
      water(262, '#134058', 0.25);
      arm(70, 0.35, 350, 1.5, 44, '#5c2340');
      arm(372, -0.35, 350, -1.5, 44, '#5c2340');
      arm(158, -0.4, 330, -1.8, 52, '#7d2d4c');
      arm(286, 0.4, 330, 1.8, 52, '#7d2d4c');
      blob([mid - 64, 372, mid - 74, 250, mid - 44, 196, mid, 196, mid + 44, 196, mid + 74, 250, mid + 64, 372], '#94385a');
      for (const d of [-1, 1]) {
        g.beginPath();
        g.ellipse(mid + d * 28, 284, 15, 19, 0, 0, 7);
        g.fillStyle = '#ffd873';
        g.fill();
        g.beginPath();
        g.ellipse(mid + d * 26, 285, 4, 14, 0, 0, 7);
        g.fillStyle = '#1b0a18';
        g.fill();
      }
      water(334, '#0b2a40', 0.6);
    }
  } else {
    const swirl = (x: number, y: number, l: number, r: number, width: number, a: number) => {
      [g.lineWidth, g.strokeStyle, g.lineCap] = [width, `rgba(250, 252, 240, ${a})`, 'round'];
      g.beginPath();
      g.moveTo(x, y);
      g.bezierCurveTo(x + l * 0.35, y - r * 0.8, x + l * 0.6, y + r * 0.8, x + l, y);
      for (let i = 0; i <= 26; i++) {
        const t = i / 26;
        const q = r * (1 - t * 0.78);
        g.lineTo(x + l + Math.sin(t * 5.6) * q, y - r + Math.cos(t * 5.6) * q);
      }
      g.stroke();
    };
    const tree = (x: number, y: number, s: number, bend: number, colour: string) => {
      [g.lineWidth, g.strokeStyle, g.lineCap] = [s * 0.09, '#2a2018', 'round'];
      g.beginPath();
      g.moveTo(x, y);
      g.quadraticCurveTo(x + bend * s * 0.1, y - s * 0.5, x + bend * s * 0.55, y - s * 0.85);
      g.stroke();
      for (let i = 0; i < 12; i++) {
        const t = i / 11;
        g.beginPath();
        g.ellipse(x + bend * s * (0.25 + t * 0.85) + (rnd() - 0.5) * s * 0.18, y - s * (0.8 + rnd() * 0.32), s * (0.26 - t * 0.09), s * (0.17 - t * 0.05), bend * 0.35, 0, 7);
        g.fillStyle = i % 3 ? colour : '#8fae5a';
        g.fill();
      }
    };
    const cloud = (x: number, y: number, s: number, colour: string) => {
      g.fillStyle = colour;
      g.beginPath();
      for (const [dx, dy, r] of [[-1, 0, 0.42], [-0.5, -0.28, 0.52], [0.1, -0.4, 0.62], [0.65, -0.16, 0.5], [1.1, 0.04, 0.36]]) g.moveTo(x + dx * s, y + dy * s), g.arc(x + dx * s, y + dy * s, r * s, 0, 7);
      g.rect(x - s, y, s * 2.1, s * 0.4);
      g.fill();
    };
    if (rank === 0) {
      glow(120, 96, 130, '#fffbe0', 0.9);
      cloud(320, 96, 44, 'rgba(255, 255, 250, 0.85)');
      ridge(246, 44, '#8fb68a');
      ridge(286, 36, '#5f9360');
      ridge(328, 26, '#36704a');
      swirl(40, 214, 190, 34, 7, 0.9);
      swirl(150, 268, 180, 24, 5, 0.75);
      for (let i = 0; i < 26; i++) {
        const x = rnd() * W;
        [g.lineWidth, g.strokeStyle] = [2, '#8a9f4e'];
        g.beginPath();
        g.moveTo(x, 400);
        g.quadraticCurveTo(x + 2, 372, x + 16, 352 + rnd() * 16);
        g.stroke();
      }
    } else if (rank === 1) {
      cloud(90, 90, 50, 'rgba(250, 248, 230, 0.7)');
      ridge(262, 40, '#7ba07a');
      swirl(10, 156, 250, 46, 8, 0.85);
      tree(70, 330, 120, 1, '#4f7d3c');
      tree(210, 344, 165, 1, '#3f6d34');
      swirl(90, 296, 250, 34, 6, 0.8);
      ridge(338, 24, '#2f5c3c');
      for (let i = 0; i < 26; i++) {
        g.save();
        g.translate(180 + rnd() * 260, 90 + rnd() * 220);
        g.rotate(rnd() * 6);
        g.fillStyle = ['#c9a43e', '#8fae5a', '#d97f35'][i % 3];
        g.beginPath();
        g.ellipse(0, 0, 8, 3.4, 0, 0, 7);
        g.fill();
        g.restore();
      }
    } else if (rank === 2) {
      for (let i = 0; i < 6; i++) cloud(30 + i * 82, 78 + (i % 2) * 34, 62, ['#3b4d5a', '#4c616a'][i % 2]);
      ridge(276, 40, '#3f6255');
      tree(110, 344, 130, 1.25, '#35573a');
      tree(300, 350, 150, 1.25, '#2d4d36');
      ridge(336, 22, '#22403a');
      g.lineCap = 'round';
      for (let i = 0; i < 130; i++) {
        const [x, y, l] = [rnd() * (W + 80) - 20, rnd() * H, 14 + rnd() * 26];
        [g.lineWidth, g.strokeStyle] = [1 + rnd() * 1.4, `rgba(222, 238, 236, ${0.25 + rnd() * 0.4})`];
        g.beginPath();
        g.moveTo(x, y);
        g.lineTo(x - l * 0.75, y + l);
        g.stroke();
      }
    } else {
      glow(130, 200, 220, '#dfe9c8', 0.45);
      ridge(300, 40, '#2c3f42');
      for (let i = 0; i < 30; i++) {
        const t = i / 29;
        const w = 150 * (1 - t) ** 1.25 + 9;
        const x = 268 + Math.sin(t * 5) * 20 * t - t * 40;
        g.beginPath();
        g.ellipse(x, 96 + t * 236, w, 8 + w * 0.13, -0.06, 0, 7);
        g.fillStyle = `rgba(${96 + t * 70}, ${108 + t * 62}, ${112 + t * 44}, 0.5)`;
        g.fill();
        [g.lineWidth, g.strokeStyle] = [2, 'rgba(235, 240, 226, 0.3)'];
        g.beginPath();
        g.ellipse(x, 96 + t * 236, w, 8 + w * 0.13, -0.06, 0.3 + rnd(), 2.6 + rnd());
        g.stroke();
      }
      for (let i = 0; i < 7; i++) cloud(10 + i * 74, 62 + (i % 2) * 24, 64, ['#20283c', '#2e3950'][i % 2]);
      g.save();
      [g.shadowColor, g.shadowBlur] = ['#fff3a8', 26];
      g.fillStyle = '#fff6c4';
      g.beginPath();
      for (const [x, y] of [[118, 96], [70, 214], [104, 210], [66, 326], [156, 188], [118, 192], [160, 96]]) g.lineTo(x, y);
      g.closePath();
      g.fill();
      g.restore();
      ridge(346, 20, '#141d24');
    }
  }
  // Paper grain and a soft edge hold the set together.
  const grain = g.getImageData(0, 0, W, H);
  for (let i = 0; i < grain.data.length; i += 4) {
    const d = (rnd() - 0.5) * 9;
    for (let k = 0; k < 3; k++) grain.data[i + k] += d;
  }
  g.putImageData(grain, 0, 0);
  const edge = g.createRadialGradient(mid, H * 0.45, H * 0.4, mid, H / 2, H * 0.85);
  edge.addColorStop(0, 'rgba(10, 4, 8, 0)');
  edge.addColorStop(1, 'rgba(10, 4, 8, 0.45)');
  g.fillStyle = edge;
  g.fillRect(0, 0, W, H);
  return c.toDataURL('image/webp', 0.9);
}

const b = await browser();
try {
  const page = await b.newPage();
  for (let n = 1; n <= 12; n++) {
    const url: string = await page.evaluate(paint, [n, W, H]);
    writeFileSync(join(root, `packages/cli/templates/cards/images/card-${String(n).padStart(2, '0')}.webp`), Buffer.from(url.split(',')[1], 'base64'));
  }
} finally {
  await b.close();
}
