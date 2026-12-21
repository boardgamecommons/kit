// Suit Streak's Compatibility renderer: the same Scene as draw.ts, as SVG, for devices without usable WebGL.
// It draws; it never decides. Anything the game shows is decided in model.ts.
import { SEAT_SHAPES } from '@boardgamecommons/core';
import { HC_MARK, token } from '@boardgamecommons/presentation';
import type { Drag } from '@boardgamecommons/presentation';
import { suitOf, type CardData, type TableScene, type Thing } from './model.ts';

function Face({ c, w, h }: { c: CardData; w: number; h: number }) {
  const suit = suitOf(c.suit);
  return (
    <>
      <rect width={w} height={h} rx={14} fill="#f8f1e3" stroke={suit.colour} strokeWidth={3} />
      <rect x={12} y={44} width={w - 24} height={h * 0.42} rx={8} fill={suit.colour} />
      {c.image && <image href={c.image} x={12} y={44} width={w - 24} height={h * 0.42} preserveAspectRatio="xMidYMid slice" />}
      <text x={14} y={36} fontSize={30} fontWeight="bold" fill={suit.colour}>{c.value}</text>
      <text x={w - 14} y={32} fontSize={22} textAnchor="end" fill={suit.colour}>{suit.mark}</text>
      <text x={w / 2} y={h * 0.42 + 72} fontSize={17} fontWeight="bold" textAnchor="middle" fill="#1d1b18">{c.name}</text>
      <text x={w / 2} y={h * 0.42 + 94} fontSize={13} textAnchor="middle" fill="#55504a">{c.text}</text>
    </>
  );
}

function ThingSvg({ t, drag, contrast }: { t: Thing; drag: Drag; contrast: boolean }) {
  if (t.kind === 'card') {
    const d = drag?.id === t.id ? drag : null;
    const lift = t.selected ? 26 : 0;
    return (
      <g transform={`translate(${t.x + (d?.dx ?? 0)} ${t.y - lift + (d?.dy ?? 0)})`}>
        {contrast && (t.legal || t.selected) && <rect x={-5} y={-5} width={t.w + 10} height={t.h + 10} rx={18} fill="none" stroke={HC_MARK.halo} strokeWidth={10} />}
        {(t.legal || t.selected) && <rect x={-5} y={-5} width={t.w + 10} height={t.h + 10} rx={18} fill="none" stroke={contrast ? (t.selected ? HC_MARK.chosen : HC_MARK.legal) : t.selected ? '#f0c060' : '#9fd8b0'} strokeWidth={t.selected || contrast ? 5 : 3} />}
        <Face c={t.card} w={t.w} h={t.h} />
      </g>
    );
  }
  if (t.kind === 'played')
    return (
      <g transform={`translate(${t.x} ${t.y})`}>
        {t.card ? <Face c={t.card} w={t.w} h={t.h} /> : <rect width={t.w} height={t.h} rx={14} fill="none" stroke="#f1e6cf" strokeOpacity={0.5} strokeWidth={3} />}
      </g>
    );
  if (t.kind === 'deck')
    return (
      <g transform={`translate(${t.x} ${t.y})`}>
        <rect width={t.w} height={t.h} rx={12} fill="#5a2f1e" stroke="#d9b26a" strokeWidth={3} />
        <text x={t.w / 2} y={t.h / 2 + 9} fontSize={26} fontWeight="bold" textAnchor="middle" fill="#f8f1e3">{t.count}</text>
      </g>
    );
  if (t.kind === 'seat')
    return (
      <g transform={`translate(${t.x} ${t.y})`}>
        <rect width={t.w} height={t.h} rx={16} fill="#1b120c" fillOpacity={0.55} stroke={t.active ? '#f0c060' : token(`--bgc-seat-${t.index % SEAT_SHAPES.length}`)} strokeWidth={t.active ? 4 : 2} />
        <text x={14} y={30} fontSize={18} fontWeight="bold" fill="#f8f1e3">{t.name}</text>
        <text x={t.w - 14} y={36} fontSize={30} fontWeight="bold" textAnchor="end" fill="#f0c060">{t.score}</text>
        <text x={14} y={t.h - 18} fontSize={16} fill="#f1e6cf">{t.cards} cards</text>
      </g>
    );
  return null;
}

export function Compat({ scene, drag, contrast }: { scene: TableScene; drag: Drag; contrast: boolean }) {
  return (
    <svg className="stage-svg" viewBox={`0 0 ${scene.width} ${scene.height}`} aria-hidden="true">
      <rect width={scene.width} height={scene.height} rx={24} fill="#1f513b" />
      {scene.items.map((t) => (
        <ThingSvg key={t.id} t={t} drag={drag} contrast={contrast} />
      ))}
    </svg>
  );
}
