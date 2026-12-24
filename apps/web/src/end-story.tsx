// The end-of-game screen's story: what swung the game. The panel that shares its final board (share-board.tsx) loads with the story.
import { useEffect, useRef, useState } from 'react';
import { withNames, type SeatId } from '@boardgamecommons/core';
import type { GamePage } from './story-frame.ts';
import type { ShareBoard } from './share-board.tsx';
import type { tellStory, Told } from './story.ts';

export type Match = { tableId: string; moves: number; game: GamePage };
export type Get = Parameters<typeof tellStory>[0]['get'];
export const kit = () => import('./story-kit.ts');

type Story = { told?: Told | null; ShareBoard?: typeof ShareBoard };

/** The story of a finished match, asked for once `match` is set: `told` is undefined until it comes, and null when there is none to tell. */
export function useStory(match: Match | null, get: Get): Story {
  const [story, setStory] = useState<Story & { tableId: string } | null>(null);
  const latest = useRef(match);
  latest.current = match;
  const tableId = match?.tableId;
  useEffect(() => {
    if (!tableId) return;
    let gone = false;
    Promise.all([kit().then((k) => k.tellStory({ ...latest.current!, get })), import('./share-board.tsx')])
      .then(([told, { ShareBoard }]) => ({ told, ShareBoard }), () => ({ told: null }))
      .then((next) => !gone && setStory({ tableId, ...next }));
    return () => void (gone = true);
  }, [tableId, get]);
  return story && story.tableId === tableId ? story : {};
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
