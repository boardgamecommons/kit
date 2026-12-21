// Plain-text Move Log formatter for Terraces events. No HTML, no DOM dependencies.
import type { GameEvent, SeatId } from '@boardgamecommons/core';

const KIND_LABEL: Record<string, string> = { herb: 'Herb', bloom: 'Bloom', vine: 'Vine', pond: 'Pond' };

export function describeEvent(event: GameEvent, _seatNames: Record<SeatId, string>): string | null {
  switch (event.type) {
    case 'terraces.place': {
      const kind = typeof event.tileKind === 'string' ? KIND_LABEL[event.tileKind] ?? event.tileKind : 'Tile';
      const x = typeof event.x === 'number' ? event.x : null;
      const y = typeof event.y === 'number' ? event.y : null;
      const pts = typeof event.points === 'number' ? event.points : 0;
      if (x === null || y === null) return null;
      return `placed ${kind} at Row ${y + 1}, Column ${x + 1} (+${pts} pt${pts === 1 ? '' : 's'})`;
    }
    case 'terraces.draw': {
      const drew = typeof event.drew === 'number' ? event.drew : 0;
      return drew > 0 ? 'drew a tile' : 'ended turn (bag empty)';
    }
    case 'terraces.drew': {
      const kind = typeof event.tileKind === 'string' ? KIND_LABEL[event.tileKind] ?? event.tileKind : null;
      return kind ? `received ${kind}` : null;
    }
    default:
      return null;
  }
}
