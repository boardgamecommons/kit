// The game frame's entry: bgc bundles this file, and what it imports, into ui/main.js.
// model.ts says what the table shows, art.ts paints it, and the Kit does the rest on ADR 0005's stack (React 19, PixiJS v8, @dnd-kit, Howler.js).
import { mount, painted, play } from '@boardgamecommons/presentation';
import { art } from './art.ts';
import { model } from './model.ts';

mount({
  model,
  ...painted(art),
  board: 'Crosslight board, 7 by 7',
  onFrame(next, prev) {
    if (!prev || next.frame.seq === prev.frame.seq) return;
    const out = next.frame.log.at(-1)?.events.filter((e) => e.type === 'out').length ?? 0;
    play(out ? 4 + out : 0);
  },
});
