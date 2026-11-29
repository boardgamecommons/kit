import { connectToShell } from '@boardgamecommons/core';
import type { Json } from '@boardgamecommons/core';

const stage = document.getElementById('stage')!;
let propose: (m: Json) => void = () => {};
connectToShell(({ frame }) => {
  const b = document.createElement('button');
  b.textContent = `Turn ${(frame.view as { turn: number }).turn}: next`;
  b.dataset.moveIndex = '0';
  b.disabled = frame.legalMoves.length === 0;
  b.onclick = () => propose(frame.legalMoves[0]);
  stage.replaceChildren(b);
}).then((c) => (propose = c.propose));
