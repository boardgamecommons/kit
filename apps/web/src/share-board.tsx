// The picture of a finished game's board, to share. Loaded when a game ends, because nobody needs it before.
import { useEffect, useMemo, useRef, useState } from 'react';
import type { SeatId } from '@boardgamecommons/core';
import { kit, type Get, type Match } from './end-story.tsx';
import type { sideResult } from './match-summary.ts';
import type { Told } from './story.ts';

const canShareFiles = (file: File) => typeof navigator.canShare === 'function' && navigator.canShare({ files: [file] });

/** The final board as an image, with "Player 1" for everyone until the sharer turns names on. */
export function ShareBoard({ told, match, get, people, winners, side, gameName, onBack }: {
  told: Told;
  match: Match;
  get: Get;
  /** The people at the table, by seat. A bot has no name to hide. */
  people: Record<SeatId, string>;
  winners: readonly SeatId[];
  /** The team or table that won, when it wasn't a player. */
  side: ReturnType<typeof sideResult>;
  gameName: string;
  onBack: () => void;
}) {
  const [named, setNamed] = useState(false);
  const [file, setFile] = useState<{ named: boolean; file: File; url: string } | null>(null);
  const [failed, setFailed] = useState(false);
  const back = useRef<HTMLButtonElement>(null);
  const latest = useRef({ told, match, people, winners, side, gameName });
  latest.current = { told, match, people, winners, side, gameName };
  useEffect(() => back.current?.focus({ preventScroll: true }), []);
  useEffect(() => {
    let gone = false;
    let url = '';
    setFailed(false);
    (async () => {
      const o = latest.current;
      const { shareImage, tellStory } = await kit();
      // With names, the game draws the board again: the story on screen was told without them.
      const story = named ? await tellStory({ ...o.match, get, named: o.people }) : o.told;
      const image = story && (await shareImage({ told: story, winners: o.winners, side: o.side, gameName: o.gameName }));
      if (gone) return;
      if (!image) return setFailed(true);
      url = URL.createObjectURL(image);
      setFile({ named, url, file: new File([image], `${o.gameName.toLowerCase().replace(/[^a-z0-9]+/g, '-') || 'board'}.jpg`, { type: image.type }) });
    })().catch(() => !gone && setFailed(true));
    return () => {
      gone = true;
      if (url) URL.revokeObjectURL(url);
    };
  }, [named, get]);
  // Never the other setting's image, not even for the moment it takes to paint the new one.
  const ready = file?.named === named ? file : null;
  const share = useMemo(() => ready && canShareFiles(ready.file), [ready]);
  return (
    <div className="summary-share" data-testid="share-board">
      <div className="summary-share-image" aria-busy={(!ready && !failed) || undefined}>
        {ready ? <img src={ready.url} width={1200} height={850} alt={named ? 'The final board, with names' : 'The final board, without names'} data-testid="share-image" />
          : failed && <p role="alert">Could not draw this board.</p>}
      </div>
      <label className="summary-share-names">
        <input type="checkbox" data-testid="share-names" checked={named} onChange={(e) => setNamed(e.target.checked)} />
        Show names
      </label>
      <div className="summary-actions">
        <button ref={back} type="button" className="secondary" data-testid="share-back" onClick={onBack}>Back</button>
        {share ? (
          <button type="button" className="primary" data-testid="share-send" onClick={() => void navigator.share({ files: [ready!.file] }).catch(() => {})}>Share</button>
        ) : (
          <a className="btn primary" data-testid="share-save" aria-disabled={!ready || undefined} {...(ready ? { href: ready.url, download: ready.file.name } : {})}>Save image</a>
        )}
      </div>
    </div>
  );
}
