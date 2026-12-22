// The game frame's entry: bgc bundles this file, and what it imports, into ui/main.js.
// model.ts says what the table shows, art.ts paints it, and the Kit does the rest on ADR 0005's stack (React 19, PixiJS v8, @dnd-kit, Howler.js).
import { mount, painted, play } from '@boardgamecommons/presentation';
import { CARDS } from '../src/cards.ts';
import { art } from './art.ts';
import { describeEvent, model } from './model.ts';

const suit = (id: string) => CARDS.find((c) => c.id === id)?.fields.suit;
let streak = 0;

mount({
  model,
  ...painted(art),
  board: 'Suit Streak table',
  describeEvent,
  onFrame(next, prev) {
    const last = (next.frame.view as { last: string | null }).last;
    const before = prev && (prev.frame.view as { last: string | null }).last;
    if (!prev || last === before || !last) return;
    // Two cards of one suit in a row raise the pitch, as the score doubles.
    streak = before && suit(last) === suit(before) ? streak + 1 : 0;
    play(streak);
  },
});
