// Compact bottom ReplayBar for visual post-match replay scrubbing and playback.
// Follows DESIGN.md tokens (--bgc-*) with 44px touch targets and WCAG AA contrast.
import type { RefObject } from 'react';
import { ariaDisabledButton } from './focus-guard.ts';
import { LessonStudio } from './lesson-studio.tsx';
import { ToggleButton } from './toggle-button.tsx';

export const REPLAY_SPEEDS = [0.5, 1, 2] as const;
export type ReplaySpeed = (typeof REPLAY_SPEEDS)[number];

export interface ReplayBarProps {
  onBranch?: () => void;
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
  barRef?: RefObject<HTMLDivElement | null>;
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
  onBranch,
  practiceTable,
  onPause,
  moveIndex,
  totalMoves,
  options,
  playing,
  seeking,
  speed,
  inert,
  barRef,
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

  function step(id: string, label: string, key: string, onClick: () => void, disabled: boolean, path: string) {
    return (
      <button type="button" className="secondary replay-icon-btn" data-testid={`replay-${id}`}
        aria-label={label} title={`${label} (${key})`} {...ariaDisabledButton(disabled || noMoves, onClick)}>
        <svg className="btn-icon" viewBox="0 0 20 20" width="18" height="18" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
          <path d={path} />
        </svg>
      </button>
    );
  }

  return (
    <div
      ref={barRef}
      className="replay-bar"
      role="toolbar"
      aria-label="Replay controls"
      data-testid="replay-bar"
      inert={inert}
    >
      <div className="replay-transport" role="group" aria-label="Playback transport">
        {step('first', 'First move', 'Home', onFirst, atStart, 'M5 5v10 M14.5 5.5L9.5 10l5 4.5')}
        {step('prev', 'Step back', 'Left arrow', onPrev, atStart, 'M12.5 5.5L7.5 10l5 4.5')}
        <ToggleButton
          className="primary replay-icon-btn replay-play-btn"
          data-testid="replay-play"
          label="Play replay"
          pressed={playing}
          onToggle={onTogglePlay}
          iconOnly
          title="Play replay (Space)"
          disabled={noMoves}
          icon={
            playing ? (
              <svg className="btn-icon" viewBox="0 0 20 20" width="18" height="18" fill="currentColor" aria-hidden="true">
                <rect x="5" y="4" width="3.5" height="12" rx="1" />
                <rect x="11.5" y="4" width="3.5" height="12" rx="1" />
              </svg>
            ) : (
              <svg className="btn-icon" viewBox="0 0 20 20" width="18" height="18" fill="currentColor" aria-hidden="true">
                <path d="M6.5 4.5l9 5.5-9 5.5V4.5z" />
              </svg>
            )
          }
        />
        {step('next', 'Step forward', 'Right arrow', onNext, atEnd, 'M7.5 5.5l5 4.5-5 4.5')}
        {step('last', 'Last move', 'End', onLast, atEnd, 'M5.5 5.5l5 4.5-5 4.5 M15 5v10')}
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

      {onBranch && <button type="button" className="secondary" data-testid="replay-branch" {...ariaDisabledButton(atEnd || seeking, onBranch)}>Try from here</button>}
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
