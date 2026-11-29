// Shell <-> game frame protocol. The game UI runs in a cross-origin sandboxed iframe with no network;
// it only ever sees Frames (already projected for its seat) and can only propose moves.
import type { Frame, Json } from './types.ts';

/** Shell to game frame. `pending` is a chosen legal move awaiting the player's confirm. */
export type ToGame = { t: 'frame'; frame: Frame; pending: Json | null };
/** The player's display settings (PRD T-8): root text size in percent, and animation speed. */
export type Settings = { text: number; motion: '1x' | '2x' | 'off' };
/** Everything the shell sends on the port. connectToShell applies `settings` itself; the game UI sees only ToGame. */
export type ToFrame = ToGame | { t: 'settings'; settings: Settings };
/** Game frame to shell. The shell checks `move` against the frame's legal moves; anything else goes to the
 * server, whose refusal carries the rules' own plain-text reason (T-4). */
/** `shown` acknowledges that the UI has drawn frame `seq`, so the shell offers the turn only on a board the player sees. */
export type ToShell = { t: 'propose'; move: Json } | { t: 'ready' } | { t: 'shown'; seq: number } | { t: 'size'; height: number };

export const INIT = 'bgc-init';

/** Call from the game UI bundle. Resolves once the shell hands over its MessagePort. */
export function connectToShell(onFrame: (msg: ToGame) => void): Promise<{ propose(move: Json): void }> {
  return new Promise((resolve) => {
    addEventListener('message', function init(e: MessageEvent) {
      if (e.source !== parent || e.data?.t !== INIT || !e.ports[0]) return;
      removeEventListener('message', init);
      const port = e.ports[0];
      const send = (msg: ToShell) => port.postMessage(msg);
      // A full-height body keeps its box when its content spills past it, so overflow counts too, measured after each frame and settings change.
      const body = document.body;
      const report = () => send({ t: 'size', height: Math.max(document.documentElement.scrollHeight, Math.ceil(body.getBoundingClientRect().bottom + parseFloat(getComputedStyle(body).marginBottom))) });
      port.onmessage = (m) => {
        const msg = m.data as ToFrame;
        if (msg?.t === 'settings') applySettings(msg.settings);
        else {
          onFrame(msg); // a game UI draws synchronously here
          if (msg?.t === 'frame') send({ t: 'shown', seq: msg.frame.seq });
        }
        requestAnimationFrame(report);
      };
      send({ t: 'ready' });
      // A game laid out for its viewport reports its frame height and keeps the full-viewport table (ADR 0005 (b)5); one whose content is taller gets the flow layout, sized to the content.
      new ResizeObserver(report).observe(document.body);
      resolve({ propose: (move) => send({ t: 'propose', move }) });
    });
  });
}

/** Applies settings to a document: root font size, and data-motion, which TOKENS_CSS maps to --bgc-motion. */
export function applySettings({ text, motion }: Settings, doc: Document = document): void {
  doc.documentElement.style.fontSize = `${Number(text)}%`;
  doc.documentElement.dataset.motion = motion;
}

/** Index of `move` in the frame's legal moves, or -1. */
export function legalIndex(frame: Frame, move: Json): number {
  const key = JSON.stringify(move);
  return frame.legalMoves.findIndex((m) => JSON.stringify(m) === key);
}
