// Plain-text fallback formatter for structured GameEvents when neither GameEvent.summary nor GameUi.describeEvent
// supplies a custom string. Formats nested arrays and plain objects as readable key-value summaries instead of dropping them.
import type { GameEvent, Json } from '@boardgamecommons/core';

const IGNORED_KEYS = new Set(['type', 'summary', 'visibleTo', 'round']);

function formatValue(v: Json | undefined, formatKey: (k: string) => string, seats?: ReadonlySet<string>, name?: (seat: string) => string, depth = 0): string {
  if (v === null || v === undefined) return '';
  if (typeof v === 'string') {
    if (seats?.has(v) && name) return name(v);
    return v.replace(/[-_]/g, ' ');
  }
  if (typeof v === 'number' || typeof v === 'boolean') return String(v);
  if (depth > 3) return JSON.stringify(v);
  if (Array.isArray(v)) {
    return v.map((item) => formatValue(item, formatKey, seats, name, depth + 1)).filter(Boolean).join(', ');
  }
  return Object.entries(v)
    .map(([k, val]) => {
      const fv = formatValue(val, formatKey, seats, name, depth + 1);
      return fv ? `${formatKey(k)}: ${fv}` : '';
    })
    .filter(Boolean)
    .join(', ');
}

/** Plain text for a structured event: "hearts.play-card" {card: "QS"} reads "play card QS". The mover is shown already. */
export function describe(e: GameEvent, mover: string, name: (seat: string) => string, seats?: readonly string[]): string {
  if (typeof e.summary === 'string' && e.summary) return e.summary;
  const seatSet = seats ? new Set(seats) : undefined;
  const formatKey = (k: string) => (seatSet?.has(k) ? name(k) : k.replace(/[-_]/g, ' '));
  return [
    e.type.split('.').at(-1)!.replace(/[-_]/g, ' '),
    ...Object.entries(e).flatMap(([k, v]) => {
      if (IGNORED_KEYS.has(k) || v === null || v === undefined || typeof v === 'boolean' || (k === 'seat' && v === mover)) return [];
      if (k === 'seat' || k === 'target') return [name(String(v))];
      if (typeof v === 'object') {
        const formatted = formatValue(v, formatKey, seatSet, name);
        return formatted ? [`${k.replace(/[-_]/g, ' ')} (${formatted})`] : [];
      }
      return [String(v).replace(/[-_]/g, ' ')];
    }),
  ].join(' ');
}
