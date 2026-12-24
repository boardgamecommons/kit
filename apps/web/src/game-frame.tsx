// The table's game frame. It sits in a shadow root, so `parent.frames` doesn't list it: the page that tells the story of a finished game
// must not be handed a frame that holds names and hands (story-frame.ts, which names what this doesn't stop).
import { useCallback, useState, type CSSProperties, type Ref, type SyntheticEvent } from 'react';
import { createPortal } from 'react-dom';

const FILL: CSSProperties = { display: 'block', width: '100%', height: '100%', border: 0 };

export function GameFrame({ frameRef, src, page, onLoad, loading, inert, style }: {
  frameRef: Ref<HTMLIFrameElement>;
  src: string;
  /** The page itself, for a table on this device. It stands in for `src`. */
  page?: string;
  onLoad: (e: SyntheticEvent<HTMLIFrameElement>) => void;
  loading?: 'waiting' | 'game';
  inert: boolean;
  style?: CSSProperties;
}) {
  const [root, setRoot] = useState<ShadowRoot | null>(null);
  const holder = useCallback((el: HTMLDivElement | null) => {
    if (el) setRoot(el.shadowRoot ?? el.attachShadow({ mode: 'open', delegatesFocus: true }));
  }, []);
  return (
    <div ref={holder} className="game" data-testid="game-holder" data-loading={loading} inert={inert} style={style}>
      {root && createPortal(
        <iframe ref={frameRef} data-testid="game-frame" title="Game board" sandbox="allow-scripts" style={FILL} onLoad={onLoad} {...(page ? { srcDoc: page } : { src })} />,
        root,
      )}
    </div>
  );
}
