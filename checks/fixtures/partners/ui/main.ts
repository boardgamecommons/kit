import { connectToShell } from '@boardgamecommons/core';
import type { Json } from '@boardgamecommons/core';

const stage = document.getElementById('stage')!;
let propose: (m: Json) => void = () => {};
connectToShell(({ frame }) => {
  stage.replaceChildren(
    ...(frame.legalMoves as { type: string }[]).map((move, i) => {
      const b = document.createElement('button');
      b.textContent = move.type;
      b.dataset.moveIndex = String(i);
      b.onclick = () => propose(move);
      return b;
    }),
  );
}).then((c) => (propose = c.propose));
