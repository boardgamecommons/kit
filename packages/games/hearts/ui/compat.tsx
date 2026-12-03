// Hearts' Compatibility renderer: the same Scene as draw.ts, as SVG. Draws only.
import { HC_MARK, token } from '@boardgamecommons/presentation';
import { ink, rank, suit, SUIT_SYM, type HeartsScene, type Thing } from './model.ts';

function Face({ card, w, h }: { card: string; w: number; h: number }) {
  return (
    <>
      <rect width={w} height={h} rx={8} fill="#fbf8f1" stroke="#b9b2a4" strokeWidth={1.5} />
      <text x={5} y={w * 0.28} fontSize={w * 0.26} fontWeight="bold" fill={ink(card)}>{rank(card)}</text>
      <text x={5} y={w * 0.56} fontSize={w * 0.26} fill={ink(card)}>{SUIT_SYM[suit(card)]}</text>
      <text x={w * 0.58} y={h * 0.6} fontSize={w * 0.6} textAnchor="middle" dominantBaseline="middle" fill={ink(card)}>{SUIT_SYM[suit(card)]}</text>
    </>
  );
}

function ThingSvg({ t, contrast }: { t: Thing; contrast: boolean }) {
  if (t.kind === 'hand' || t.kind === 'played') {
    const lift = t.kind === 'hand' && t.selected ? 14 : 0;
    const marked = t.kind === 'hand' && (t.selected || t.legal);
    const ring = contrast && marked ? (t.selected ? HC_MARK.chosen : HC_MARK.legal) : t.kind === 'hand' ? (t.selected ? '#f0c060' : t.legal ? '#7fd29b' : null) : t.led ? '#f0c060' : null;
    return (
      <g transform={`translate(${t.x} ${t.y - lift})`}>
        <Face card={t.card} w={t.w} h={t.h} />
        {contrast && marked && <rect x={-3} y={-3} width={t.w + 6} height={t.h + 6} rx={10} fill="none" stroke={HC_MARK.halo} strokeWidth={9} />}
        {ring && <rect x={-3} y={-3} width={t.w + 6} height={t.h + 6} rx={10} fill="none" stroke={ring} strokeWidth={(t.kind === 'hand' && t.selected) || (contrast && marked) ? 4 : 2.5} />}
        {t.kind === 'hand' && !t.legal && !t.selected && <rect width={t.w} height={t.h} rx={8} fill="#0b1a12" fillOpacity={0.35} />}
      </g>
    );
  }
  if (t.kind === 'slot')
    return (
      <g transform={`translate(${t.x} ${t.y})`}>
        <rect width={t.w} height={t.h} rx={8} fill="none" stroke="#d7e6dc" strokeOpacity={0.35} strokeWidth={2} />
        <text x={t.w / 2} y={t.h / 2} textAnchor="middle" dominantBaseline="middle" fontSize={14} fill="#d7e6dc">{t.note}</text>
      </g>
    );
  if (t.kind === 'seat')
    return (
      <g transform={`translate(${t.x} ${t.y})`}>
        <rect width={t.w} height={t.h} rx={12} fill="#0b1a12" fillOpacity={0.55} stroke={t.active ? '#f0c060' : token(`--bgc-seat-${t.index % 4}`)} strokeWidth={t.active ? 3 : 1.5} />
        <text x={10} y={22} fontSize={15} fontWeight="bold" fill="#f4f1ea">{t.name}</text>
        <text x={t.w - 10} y={26} fontSize={22} fontWeight="bold" textAnchor="end" fill="#f0c060">{t.score}</text>
        <text x={10} y={t.h - 10} fontSize={12} fill="#cfe0d5">{t.detail}</text>
      </g>
    );
  return (
    <g transform={`translate(${t.x} ${t.y})`}>
      {t.big && <rect width={t.w} height={t.h} rx={14} fill="#0b1a12" fillOpacity={0.7} stroke="#f0c060" strokeWidth={2} />}
      {t.text.split('\n').map((line, i, all) => (
        <text key={i} x={t.w / 2} y={t.h / 2 + (i - (all.length - 1) / 2) * 24} textAnchor="middle" dominantBaseline="middle" fontSize={t.big ? 18 : 16} fontWeight={t.big ? 'bold' : 'normal'} fill="#f4f1ea">{line}</text>
      ))}
    </g>
  );
}

export function Compat({ scene, contrast }: { scene: HeartsScene; contrast: boolean }) {
  return (
    <svg className="stage-svg" viewBox={`0 0 ${scene.width} ${scene.height}`} aria-hidden="true">
      <rect width={scene.width} height={scene.height} rx={24} fill="#1d4a35" />
      {scene.items.map((t) => (
        <ThingSvg key={t.id} t={t} contrast={contrast} />
      ))}
    </svg>
  );
}
