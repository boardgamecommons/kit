// The game frame's entry: bgc bundles this file, and what it imports, into ui/main.js.
// model.ts says what the table shows, art.ts paints it, and the Kit does the rest on ADR 0005's stack (React 19, PixiJS v8, @dnd-kit, Howler.js).
import { mount, painted, play } from '@boardgamecommons/presentation';
import { strength, type View } from '../src/index.ts';
import { art } from './art.ts';
import { model } from './model.ts';

mount({
  model,
  ...painted(art),
  board: 'Sea chart with wrecks',
  // Everyone chooses at once: a rival's choice leaves yours waiting until the round is over.
  decision: (frame) => (frame.view as unknown as View).round,
  // The move log in words.
  describeEvent: (e, names) =>
    e.type === 'reveal' ? `${names[String(e.seat)]} sent ${strength(String(e.card))} to wreck ${Number(e.wreck) + 1}${e.won ? `, +${e.won}` : ''}` : e.type === 'ready' ? 'chose' : null,
  onFrame(next, prev) {
    const [now, was] = [next, prev].map((m) => (m ? (m.frame.view as unknown as View).round : null));
    if (was !== null && now !== was) play(3);
  },
});
