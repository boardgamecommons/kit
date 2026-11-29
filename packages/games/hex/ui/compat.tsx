// Hex's Compatibility renderer: the same Scene as draw.ts, as SVG. Draws only.
import { centre, COLS, R, type HexScene } from './model.ts';
import { seatColour } from './draw.ts';

const points = (cx: number, cy: number, radius: number) =>
  Array.from({ length: 6 }, (_, i) => {
    const a = ((60 * i - 90) * Math.PI) / 180;
    return `${(cx + radius * Math.cos(a)).toFixed(1)},${(cy + radius * Math.sin(a)).toFixed(1)}`;
  }).join(' ');

function Stone({ seat, cx, cy, ghost }: { seat: 0 | 1; cx: number; cy: number; ghost?: boolean }) {
  return (
    <g opacity={ghost ? 0.55 : 1}>
      {seat === 0 ? <circle cx={cx} cy={cy} r={15} fill={seatColour(0)} /> : <rect x={cx - 14} y={cy - 14} width={28} height={28} rx={5} fill={seatColour(1)} />}
      {seat === 0 ? <circle cx={cx} cy={cy} r={6} fill="none" stroke="#fff" strokeWidth={2.5} /> : <rect x={cx - 6} y={cy - 6} width={12} height={12} fill="none" stroke="#fff" strokeWidth={2.5} />}
    </g>
  );
}

export function Compat({ scene }: { scene: HexScene }) {
  const n = scene.n;
  const half = (Math.sqrt(3) * R) / 2;
  const [tl, tr, bl, br] = [centre(0, 0), centre(n - 1, 0), centre(0, n - 1), centre(n - 1, n - 1)];
  return (
    <svg className="stage-svg" viewBox={`0 0 ${scene.width} ${scene.height}`} aria-hidden="true">
      <rect width={scene.width} height={scene.height} rx={24} fill="#1c2026" />
      <g strokeWidth={7} strokeLinecap="round">
        <path d={`M${tl[0] - 18} ${tl[1] - R - 11}L${tr[0] + 18} ${tr[1] - R - 11}M${bl[0] - 18} ${bl[1] + R + 11}L${br[0] + 18} ${br[1] + R + 11}`} stroke={seatColour(0)} />
        <path d={`M${tl[0] - half - 14} ${tl[1] - 12}L${bl[0] - half - 14} ${bl[1] + 12}M${tr[0] + half + 14} ${tr[1] - 12}L${br[0] + half + 14} ${br[1] + 12}`} stroke={seatColour(1)} />
      </g>
      {Array.from({ length: n }, (_, i) => (
        <g key={i} fill="#c9d1db" fontSize={13} textAnchor="middle" dominantBaseline="middle">
          <text x={centre(i, 0)[0]} y={centre(i, 0)[1] - R - 26}>{COLS[i]}</text>
          <text x={centre(0, i)[0] - half - 34} y={centre(0, i)[1]}>{i + 1}</text>
        </g>
      ))}
      {scene.items.map((c) => (
        <g key={c.id}>
          <polygon points={points(c.cx, c.cy, R - 1)} fill={c.selected ? '#4a4030' : c.legal ? '#3a424d' : '#2c323a'} stroke={c.selected ? '#f0c060' : '#596372'} strokeWidth={c.selected ? 3 : 1.5} />
          {c.owner !== null ? <Stone seat={c.owner} cx={c.cx} cy={c.cy} /> : c.preview !== null ? <Stone seat={c.preview} cx={c.cx} cy={c.cy} ghost /> : c.legal && <circle cx={c.cx} cy={c.cy} r={3} fill="#9fd8b0" opacity={0.7} />}
        </g>
      ))}
    </svg>
  );
}
