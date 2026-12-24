import { connectToShell } from '@boardgamecommons/core';
import type { Json } from '@boardgamecommons/core';

const stage = document.getElementById('stage')!;
let propose: (m: Json) => void = () => {};
connectToShell(({ frame }) => {
  const b = document.createElement('button');
  b.textContent = `At ${(frame.view as { at: number }).at}: throw`;
  b.disabled = frame.legalMoves.length === 0;
  b.onclick = () => propose({ kind: 'throw', far: 123_456 });
  stage.replaceChildren(b);
}).then((c) => (propose = c.propose));
