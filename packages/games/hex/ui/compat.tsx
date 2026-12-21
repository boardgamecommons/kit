// Hex's Compatibility renderer: the same Scene as draw.ts, as SVG. Draws only.
import { HC_MARK } from '@boardgamecommons/presentation';
import { boardPalette, centre, COLS, R, railGeometry, type BoardPalette, type HexScene } from './model.ts';

const points = (cx: number, cy: number, radius: number) =>
  Array.from({ length: 6 }, (_, i) => {
    const a = ((60 * i - 90) * Math.PI) / 180;
    return `${(cx + radius * Math.cos(a)).toFixed(1)},${(cy + radius * Math.sin(a)).toFixed(1)}`;
  }).join(' ');

function Stone({ seat, cx, cy, palette, ghost }: { seat: 0 | 1; cx: number; cy: number; palette: BoardPalette; ghost?: boolean }) {
  const fill = palette.seat[seat];
  const mark = palette.stoneMark[seat];
  return (
    <g opacity={ghost ? 0.55 : 1}>
      {seat === 0 ? <circle cx={cx} cy={cy} r={15} fill={fill} /> : <rect x={cx - 14} y={cy - 14} width={28} height={28} rx={5} fill={fill} />}
      {seat === 0 ? <circle cx={cx} cy={cy} r={6} fill="none" stroke={mark} strokeWidth={2.5} /> : <rect x={cx - 6} y={cy - 6} width={12} height={12} fill="none" stroke={mark} strokeWidth={2.5} />}
    </g>
  );
}

export function Compat({ scene, contrast }: { scene: HexScene; contrast: boolean }) {
  const n = scene.n;
  const half = (Math.sqrt(3) * R) / 2;
  const palette = boardPalette(undefined, contrast);
  const { rails, markers } = railGeometry(n);
  return (
    <svg className="stage-svg" viewBox={`0 0 ${scene.width} ${scene.height}`} aria-hidden="true">
      <rect width={scene.width} height={scene.height} rx={24} fill={palette.board} />
      <g strokeWidth={7} strokeLinecap="round">
        {rails.map((r) => (
          <line key={r.edge} x1={r.x1} y1={r.y1} x2={r.x2} y2={r.y2} stroke={palette.seat[r.seat]} />
        ))}
      </g>
      <g>
        {markers.map((m, i) =>
          m.shape === 'circle' ? (
            <circle key={`${m.edge}-${i}`} cx={m.x} cy={m.y} r={7} fill={palette.board} stroke={palette.seat[0]} strokeWidth={2.8} data-rail-marker="circle" data-rail-edge={m.edge} />
          ) : (
            <rect key={`${m.edge}-${i}`} x={m.x - 6.5} y={m.y - 6.5} width={13} height={13} fill={palette.board} stroke={palette.seat[1]} strokeWidth={2.8} data-rail-marker="square" data-rail-edge={m.edge} />
          ),
        )}
      </g>
      {Array.from({ length: n }, (_, i) => (
        <g key={i} fill={palette.label} fontSize={13} textAnchor="middle" dominantBaseline="middle">
          <text x={centre(i, 0)[0]} y={centre(i, 0)[1] - R - 26}>{COLS[i]}</text>
          <text x={centre(0, i)[0] - half - 34} y={centre(0, i)[1]}>{i + 1}</text>
        </g>
      ))}
      {scene.items.map((c) => (
        <g key={c.id}>
          <polygon points={points(c.cx, c.cy, R - 1)} fill={c.selected ? palette.cellSelected : c.legal ? palette.cellLegal : palette.cell} stroke={c.selected ? palette.cellSelectedStroke : palette.cellStroke} strokeWidth={c.selected ? 3 : 1.5} />
          {c.selected && contrast && <polygon points={points(c.cx, c.cy, R - 3)} fill="none" stroke={HC_MARK.halo} strokeWidth={8} />}
          {c.selected && contrast && <polygon points={points(c.cx, c.cy, R - 3)} fill="none" stroke={HC_MARK.chosen} strokeWidth={4} />}
          {c.owner !== null ? <Stone seat={c.owner} cx={c.cx} cy={c.cy} palette={palette} /> : c.preview !== null ? <Stone seat={c.preview} cx={c.cx} cy={c.cy} palette={palette} ghost /> : c.legal && (contrast ? <circle cx={c.cx} cy={c.cy} r={5} fill={HC_MARK.legal} stroke={HC_MARK.halo} strokeWidth={2.5} /> : <circle cx={c.cx} cy={c.cy} r={3.5} fill={palette.legalDot} />)}
        </g>
      ))}
    </svg>
  );
}
