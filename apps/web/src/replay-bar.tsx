// Compact bottom ReplayBar for visual post-match replay scrubbing and playback.
// Follows DESIGN.md tokens (--bgc-*) with 44px touch targets and WCAG AA contrast.
import { LessonStudio } from './lesson-studio.tsx';

export const REPLAY_SPEEDS = [0.5, 1, 2] as const;
export type ReplaySpeed = (typeof REPLAY_SPEEDS)[number];

export interface ReplayBarProps {
  practiceTable?: string;
  onPause: () => void;
  moveIndex: number;
  totalMoves: number;
  /** What the table changed from the game's defaults, in words. */
  options?: string;
  playing: boolean;
  seeking: boolean;
  speed: ReplaySpeed;
  inert?: boolean;
  onFirst: () => void;
  onPrev: () => void;
  onTogglePlay: () => void;
  onNext: () => void;
  onLast: () => void;
  onSeek: (moveIndex: number) => void;
  onSpeedChange: (speed: ReplaySpeed) => void;
  onExit: () => void;
}

export function ReplayBar({
  practiceTable,
  onPause,
  moveIndex,
  totalMoves,
  options,
  playing,
  seeking,
  speed,
  inert,
  onFirst,
  onPrev,
  onTogglePlay,
  onNext,
  onLast,
  onSeek,
  onSpeedChange,
  onExit,
}: ReplayBarProps) {
  const atStart = moveIndex <= 0;
  const atEnd = moveIndex >= totalMoves;
  const noMoves = totalMoves <= 0;

  return (
    <div
      className="replay-bar"
      role="toolbar"
      aria-label="Replay controls"
      data-testid="replay-bar"
      inert={inert}
    >
      <div className="replay-transport" role="group" aria-label="Playback transport">
        <button
          type="button"
          className="secondary replay-icon-btn"
          data-testid="replay-first"
          aria-label="First move"
          title="First move (Home)"
          disabled={atStart || noMoves}
          onClick={onFirst}
        >
          <svg className="btn-icon" viewBox="0 0 20 20" width="18" height="18" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
            <path d="M5 5v10" />
            <path d="M14.5 5.5L9.5 10l5 4.5" />
          </svg>
        </button>
        <button
          type="button"
          className="secondary replay-icon-btn"
          data-testid="replay-prev"
          aria-label="Step back"
          title="Step back (Left arrow)"
          disabled={atStart || noMoves}
          onClick={onPrev}
        >
          <svg className="btn-icon" viewBox="0 0 20 20" width="18" height="18" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
            <path d="M12.5 5.5L7.5 10l5 4.5" />
          </svg>
        </button>
        <button
          type="button"
          className="primary replay-icon-btn replay-play-btn"
          data-testid="replay-play"
          aria-label={playing ? 'Pause replay' : 'Play replay'}
          aria-pressed={playing}
          title={playing ? 'Pause (Space)' : 'Play (Space)'}
          disabled={noMoves}
          onClick={onTogglePlay}
        >
          {playing ? (
            <svg className="btn-icon" viewBox="0 0 20 20" width="18" height="18" fill="currentColor" aria-hidden="true">
              <rect x="5" y="4" width="3.5" height="12" rx="1" />
              <rect x="11.5" y="4" width="3.5" height="12" rx="1" />
            </svg>
          ) : (
            <svg className="btn-icon" viewBox="0 0 20 20" width="18" height="18" fill="currentColor" aria-hidden="true">
              <path d="M6.5 4.5l9 5.5-9 5.5V4.5z" />
            </svg>
          )}
        </button>
        <button
          type="button"
          className="secondary replay-icon-btn"
          data-testid="replay-next"
          aria-label="Step forward"
          title="Step forward (Right arrow)"
          disabled={atEnd || noMoves}
          onClick={onNext}
        >
          <svg className="btn-icon" viewBox="0 0 20 20" width="18" height="18" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
            <path d="M7.5 5.5l5 4.5-5 4.5" />
          </svg>
        </button>
        <button
          type="button"
          className="secondary replay-icon-btn"
          data-testid="replay-last"
          aria-label="Last move"
          title="Last move (End)"
          disabled={atEnd || noMoves}
          onClick={onLast}
        >
          <svg className="btn-icon" viewBox="0 0 20 20" width="18" height="18" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
            <path d="M5.5 5.5l5 4.5-5 4.5" />
            <path d="M15 5v10" />
          </svg>
        </button>
      </div>

      <div className="replay-timeline">
        <input
          type="range"
          className="replay-scrubber"
          data-testid="replay-scrubber"
          aria-label="Replay timeline scrubber"
          aria-valuemin={0}
          aria-valuemax={totalMoves}
          aria-valuenow={moveIndex}
          aria-valuetext={`Move ${moveIndex} of ${totalMoves}`}
          min={0}
          max={totalMoves}
          step={1}
          value={moveIndex}
          disabled={noMoves}
          onChange={(e) => onSeek(Number(e.target.value))}
        />
        <span
          className="replay-counter"
          data-testid="replay-counter"
          aria-live="off"
          data-seeking={seeking || undefined}
        >
          Move {moveIndex} of {totalMoves}
        </span>
        {options && <span className="replay-options" data-testid="table-options">{options}</span>}
      </div>

      {practiceTable && <LessonStudio tableId={practiceTable} position={moveIndex} seeking={seeking} pause={onPause} />}
      <div className="replay-right">
        <div className="replay-speeds" role="group" aria-label="Playback speed">
          {REPLAY_SPEEDS.map((s) => (
            <button
              key={s}
              type="button"
              className={`quiet replay-speed-btn${speed === s ? ' active' : ''}`}
              data-testid={`replay-speed-${s}`}
              aria-pressed={speed === s}
              onClick={() => onSpeedChange(s)}
            >
              {s}x
            </button>
          ))}
        </div>
        <button
          type="button"
          className="quiet replay-exit-btn"
          data-testid="replay-exit"
          onClick={onExit}
        >
          Exit replay
        </button>
      </div>
    </div>
  );
}
