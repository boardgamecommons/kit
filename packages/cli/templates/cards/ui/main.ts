// The game frame's entry: bgc bundles this file, and the .tsx it imports, into ui/main.js.
// The stack is ADR 0005's: React 19, Base UI, Motion, @dnd-kit, Howler.js and PixiJS v8. Plain DOM is only the
// Compatibility renderer, and it reads the same model as the PixiJS stage.
import { mount } from '@boardgamecommons/presentation';
import { Compat } from './compat.tsx';
import { Hud } from './hud.tsx';
import { model } from './model.ts';
import { play } from '@boardgamecommons/presentation';
import { CARDS } from '../src/cards.ts';

const suit = (id: string) => CARDS.find((c) => c.id === id)?.fields.suit;
let streak = 0;

mount({
  model,
  stage: () => import('./draw.ts'),
  Compat,
  Hud,
  board: 'Suit Streak table',
  onFrame(next, prev) {
    const last = (next.frame.view as { last: string | null }).last;
    const before = prev && (prev.frame.view as { last: string | null }).last;
    if (!prev || last === before || !last) return;
    // Two cards of one suit in a row raise the pitch, as the score doubles.
    streak = before && suit(last) === suit(before) ? streak + 1 : 0;
    play(streak);
  },
});
