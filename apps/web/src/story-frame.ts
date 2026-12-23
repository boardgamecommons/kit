// A second copy of the game's page, opened for one question about a finished game and then thrown away. The frame on the table has held
// names and a player's own hand, so nothing it says may be shared. This one is told only what the question holds.
import { HOST_PROTOCOL_VERSIONS, INIT, agreeProtocol, type Init, type ToShell } from '@boardgamecommons/core';

export type GamePage = {
  frameUrl: string;
  /** The page itself, for a table on this device. It stands in for `frameUrl`. */
  page?: string;
  /** Called when the page has loaded, before the shell's first message: `serveGame` for a table on this device. */
  loaded?(frame: Window): void;
};

export type OpenGame = {
  /** The port, once the game is ready. Never settles for a page that doesn't load, or one this shell can't speak to. */
  port: Promise<Pick<MessagePort, 'postMessage' | 'addEventListener' | 'removeEventListener'>>;
  close(): void;
};

/** Null while another frame on the page could pass this one what it knows. Any frame can reach `parent.frames`, which lists every frame but
 * those in a shadow root: this one sits in a shadow root so none can find it, and it may find none itself. */
export function openStoryFrame(game: GamePage): OpenGame | null {
  if (window.length) {
    console.error('No story: a frame outside a shadow root could speak to the game that tells it.');
    return null;
  }
  const holder = document.createElement('div');
  // In view but never seen: a browser slows the frames it knows are out of view.
  holder.style.cssText = 'position:fixed;inset:0 auto auto 0;max-width:100vw;max-height:100vh;overflow:hidden;opacity:0;pointer-events:none;z-index:-1';
  holder.inert = true;
  holder.ariaHidden = 'true';
  const frame = document.createElement('iframe');
  frame.setAttribute('sandbox', 'allow-scripts');
  frame.title = 'Game story';
  frame.style.cssText = 'width:390px;height:700px;border:0';
  const { port1, port2 } = new MessageChannel();
  const port = new Promise<MessagePort>((resolve) => {
    port1.addEventListener('message', function ready({ data }: MessageEvent<ToShell>) {
      if (data?.t !== 'ready' || agreeProtocol(HOST_PROTOCOL_VERSIONS, [data.v ?? 1]) === null) return;
      port1.removeEventListener('message', ready);
      resolve(port1);
    });
  });
  port1.start();
  frame.addEventListener('load', () => {
    game.loaded?.(frame.contentWindow!);
    // The sandboxed frame's origin is opaque, so '*' is the only target that reaches it; the port is private.
    frame.contentWindow!.postMessage({ t: INIT, versions: [...HOST_PROTOCOL_VERSIONS] } satisfies Init, '*', [port2]);
  }, { once: true });
  if (game.page) frame.srcdoc = game.page;
  else frame.src = game.frameUrl;
  holder.attachShadow({ mode: 'open' }).append(frame);
  document.body.append(holder);
  return { port, close: () => (port1.close(), holder.remove()) };
}
