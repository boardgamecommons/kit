// Terraces' Compatibility renderer: the same Scene as draw.ts, as SVG. Draws only.
import { HC_MARK } from '@boardgamecommons/presentation';
import { KIND_COLOUR, type GardenScene, type Thing, type TileKind } from './model.ts';

function Motif({ kind, x, y, w }: { kind: TileKind; x: number; y: number; w: number }) {
  const cx = x + w / 2;
  const cy = y + w / 2;
  const u = w / 24;
  const fill = '#fdf8ec';
  if (kind === 'herb') return <g fill={fill}><ellipse cx={cx - 3.5 * u} cy={cy - 2 * u} rx={3.5 * u} ry={6 * u} /><ellipse cx={cx + 3.5 * u} cy={cy - 3 * u} rx={3.5 * u} ry={6 * u} /><rect x={cx - u} y={cy} width={2 * u} height={8 * u} /></g>;
  if (kind === 'bloom') return <g fill={fill}>{[[0, -1], [1, 0], [0, 1], [-1, 0]].map(([dx, dy]) => <circle key={`${dx}${dy}`} cx={cx + dx * 4 * u} cy={cy + dy * 4 * u} r={3.6 * u} />)}<circle cx={cx} cy={cy} r={2.2 * u} fill="#f0c060" /></g>;
  if (kind === 'vine') return <g><path d={`M${cx} ${cy - 9 * u}L${cx + 9 * u} ${cy}L${cx} ${cy + 9 * u}L${cx - 9 * u} ${cy}Z`} fill="none" stroke={fill} strokeWidth={2.2 * u} /><path d={`M${cx} ${cy - 4.5 * u}L${cx + 4.5 * u} ${cy}L${cx} ${cy + 4.5 * u}L${cx - 4.5 * u} ${cy}Z`} fill={fill} /></g>;
  return <path d={`M${cx} ${cy - 9 * u}C${cx + 6 * u} ${cy - 2 * u} ${cx + 6 * u} ${cy + 7 * u} ${cx} ${cy + 7 * u}C${cx - 6 * u} ${cy + 7 * u} ${cx - 6 * u} ${cy - 2 * u} ${cx} ${cy - 9 * u}Z`} fill={fill} />;
}

function ThingSvg({ t, contrast }: { t: Thing; contrast: boolean }) {
  if (t.kind === 'cell')
    return (
      <g>
        <rect x={t.x + 3} y={t.y + 3} width={t.w - 6} height={t.h - 6} rx={8} fill={t.tile ? KIND_COLOUR[t.tile] : t.ghost ? KIND_COLOUR[t.ghost] : t.legal ? '#d9cba8' : '#c4b48f'} fillOpacity={t.ghost ? 0.6 : 1} stroke={t.selected ? '#f0c060' : t.legal ? '#2f6b2a' : 'none'} strokeWidth={t.selected ? 4 : 2} />
        {contrast && (t.legal || t.selected) && <rect x={t.x + 5} y={t.y + 5} width={t.w - 10} height={t.h - 10} rx={7} fill="none" stroke={HC_MARK.halo} strokeWidth={8} />}
        {contrast && (t.legal || t.selected) && <rect x={t.x + 5} y={t.y + 5} width={t.w - 10} height={t.h - 10} rx={7} fill="none" stroke={t.selected ? HC_MARK.chosen : HC_MARK.legal} strokeWidth={4} />}
        {(t.tile ?? t.ghost) && <Motif kind={(t.tile ?? t.ghost)!} x={t.x + t.w * 0.25} y={t.y + t.h * 0.15} w={t.w * 0.5} />}
        {t.points !== null && <text x={t.x + t.w / 2} y={t.y + t.h - 8} textAnchor="middle" fontWeight="bold" fontSize={0.24 * t.w} fill={t.ghost ? '#fdf8ec' : '#24461f'}>+{t.points}</text>}
      </g>
    );
  return (
    <g>
      <rect x={t.x} y={t.y} width={t.w} height={t.h} rx={14} fill={KIND_COLOUR[t.tile]} stroke={t.chosen ? '#f0c060' : '#fdf8ec'} strokeWidth={t.chosen ? 5 : 2} />
      <Motif kind={t.tile} x={t.x + t.w * 0.2} y={t.y + t.h * 0.12} w={t.w * 0.6} />
    </g>
  );
}

export function Compat({ scene, contrast }: { scene: GardenScene; contrast: boolean }) {
  const cells = scene.items.filter((t) => t.kind === 'cell');
  const [a, b] = [cells[0], cells[cells.length - 1]];
  return (
    <svg className="stage-svg" viewBox={`0 0 ${scene.width} ${scene.height}`} aria-hidden="true">
      <rect width={scene.width} height={scene.height} rx={24} fill="#e7dcc0" />
      <rect x={a.x - 10} y={a.y - 10} width={b.x + b.w - a.x + 20} height={b.y + b.h - a.y + 20} rx={16} fill="#8a7a5a" stroke="#5f513a" strokeWidth={3} />
      {scene.items.map((t) => (
        <ThingSvg key={t.id} t={t} contrast={contrast} />
      ))}
    </svg>
  );
}
