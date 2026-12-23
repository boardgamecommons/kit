// The end-of-game screen's story: what swung the game, and the picture of its final board to share.
import { useEffect, useMemo, useRef, useState } from 'react';
import { withNames, type SeatId } from '@boardgamecommons/core';
import type { GamePage } from './story-frame.ts';
import type { tellStory, Told } from './story.ts';

type Match = { tableId: string; moves: number; game: GamePage };
type Get = Parameters<typeof tellStory>[0]['get'];
const kit = () => import('./story-kit.ts');

/** The story of a finished match, asked for once `match` is set: undefined until it comes, null when there is none to tell. */
export function useStory(match: Match | null, get: Get): Told | null | undefined {
  const [told, setTold] = useState<{ tableId: string; story: Told | null } | null>(null);
  const latest = useRef(match);
  latest.current = match;
  const tableId = match?.tableId;
  useEffect(() => {
    if (!tableId) return;
    let gone = false;
    kit().then((k) => k.tellStory({ ...latest.current!, get })).catch(() => null).then((story) => {
      if (!gone) setTold({ tableId, story });
    });
    return () => void (gone = true);
  }, [tableId, get]);
  return told && told.tableId === tableId ? told.story : undefined;
}

/** The two or three moves that swung it. Each opens the replay where it happened. */
export function TurningPoints({ told, names, moveOf, onOpen }: {
  told: Told | null | undefined;
  names: Record<SeatId, string>;
  /** Where in the replay the log entry `seq` is, or null. */
  moveOf: (seq: number) => number | null;
  onOpen: (move: number) => void;
}) {
  const turns = told?.story?.turns ?? [];
  if (told !== undefined && !turns.length) return null;
  return (
    <section className="summary-turns" aria-labelledby="summary-turns-title" aria-busy={told === undefined || undefined}>
      <h3 id="summary-turns-title">Turning points</h3>
      <ol data-testid="summary-turns">
        {told === undefined
          ? [0, 1, 2].map((i) => <li key={i} className="summary-turn-waiting" aria-hidden="true" />)
          : turns.map((t) => {
              const move = moveOf(t.seq);
              return (
                <li key={t.seq}>
                  <button type="button" data-testid="summary-turn" disabled={move === null} onClick={() => onOpen(move!)}>
                    <span className="summary-turn-move">Move {move}</span>
                    <span>{withNames(t.text, names)}</span>
                    <svg viewBox="0 0 20 20" width="16" height="16" fill="currentColor" aria-hidden="true"><path d="M6.5 4.5l9 5.5-9 5.5V4.5z" /></svg>
                  </button>
                </li>
              );
            })}
      </ol>
    </section>
  );
}

const canShareFiles = (file: File) => typeof navigator.canShare === 'function' && navigator.canShare({ files: [file] });

/** The final board as an image, with "Player 1" for everyone until the sharer turns names on. */
export function ShareBoard({ told, match, get, people, winners, gameName, onBack }: {
  told: Told;
  match: Match;
  get: Get;
  /** The people at the table, by seat. A bot has no name to hide. */
  people: Record<SeatId, string>;
  winners: readonly SeatId[];
  gameName: string;
  onBack: () => void;
}) {
  const [named, setNamed] = useState(false);
  const [file, setFile] = useState<{ named: boolean; file: File; url: string } | null>(null);
  const [failed, setFailed] = useState(false);
  const back = useRef<HTMLButtonElement>(null);
  const latest = useRef({ told, match, people, winners, gameName });
  latest.current = { told, match, people, winners, gameName };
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
      const image = story && (await shareImage({ told: story, winners: o.winners, gameName: o.gameName }));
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
