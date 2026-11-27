// Shell <-> game frame protocol. The game UI runs in a cross-origin sandboxed iframe with no network;
// it only ever sees Frames (already projected for its seat) and can only propose moves.
import type { Frame, Json } from './types.ts';

/** Shell to game frame. `pending` is a chosen legal move awaiting the player's confirm. */
export type ToGame = { t: 'frame'; frame: Frame; pending: Json | null };
/** Game frame to shell. The shell checks `move` against the frame's legal moves; anything else goes to the
 * server, whose refusal carries the rules' own plain-text reason (T-4). */
/** `shown` acknowledges that the UI has drawn frame `seq`, so the shell offers the turn only on a board the player sees. */
export type ToShell = { t: 'propose'; move: Json } | { t: 'ready' } | { t: 'shown'; seq: number } | { t: 'size'; height: number };

export const INIT = 'boardfolk-init';

/** Call from the game UI bundle. Resolves once the shell hands over its MessagePort. */
export function connectToShell(onFrame: (msg: ToGame) => void): Promise<{ propose(move: Json): void }> {
  return new Promise((resolve) => {
    addEventListener('message', function init(e: MessageEvent) {
      if (e.source !== parent || e.data?.t !== INIT || !e.ports[0]) return;
      removeEventListener('message', init);
      const port = e.ports[0];
      const send = (msg: ToShell) => port.postMessage(msg);
      port.onmessage = (m) => {
        const msg = m.data as ToGame;
        onFrame(msg); // a game UI draws synchronously here
        if (msg?.t === 'frame') send({ t: 'shown', seq: msg.frame.seq });
      };
      send({ t: 'ready' });
      // The shell sizes the iframe to the content, so the board never scrolls inside a fixed-height frame.
      const body = document.body;
      const report = () => send({ t: 'size', height: Math.ceil(body.getBoundingClientRect().bottom + parseFloat(getComputedStyle(body).marginBottom)) });
      new ResizeObserver(report).observe(body);
      resolve({ propose: (move) => send({ t: 'propose', move }) });
    });
  });
}

/** Index of `move` in the frame's legal moves, or -1. */
export function legalIndex(frame: Frame, move: Json): number {
  const key = JSON.stringify(move);
  return frame.legalMoves.findIndex((m) => JSON.stringify(m) === key);
}
