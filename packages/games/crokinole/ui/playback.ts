import type { ToGame } from '@boardgamecommons/core';
import { along, motionOff, motionSpeed, Showing, type Shown, type Track } from '@boardgamecommons/presentation';
import { useEffect, useReducer, useRef } from 'react';
import type { State } from '../src/index.ts';
import { steps, type CrokinoleScene } from './model.ts';

type Launch = { seq: number; track: Track; start: number };
type Join = { elapsed: number; x: number; y: number };
export type Playback = Shown & {
  launch: (track: Track) => void;
  preview?: Launch;
  join?: Join;
  skip: () => void;
};

/** Trim the previewed time from every path. Only the shooter needs a spatial bridge. */
export function resume(track: Track, join: Join, shooter: boolean): Track {
  const { elapsed, x, y } = join;
  const start = shooter ? { x, y } : along(track, elapsed);
  const at: Track['at'] = [[0, start.x, start.y]];
  for (const [ms, px, py] of track.at) if (ms > elapsed) at.push([ms - elapsed, px, py]);
  return { ...track, at };
}

export function usePlayback(msg: ToGame): Playback {
  const [, redraw] = useReducer(n => n + 1, 0);
  const state = useRef<{ showing: Showing; last: ToGame; preview?: Launch; join?: Join; seq?: number }>(null);
  const s = state.current ??= { showing: new Showing(msg), last: msg };
  if (s.last !== msg) {
    s.last = msg;
    s.showing.add(msg, motionOff() || document.hidden, (next, prev) => {
      const plan = steps(next, prev);
      const shot = (next.frame.view as unknown as State).last?.shot;
      const slide = plan.find(p => p.name === 'slide');
      if (slide && s.preview?.seq === prev.frame.seq && shot?.seat === next.frame.seat) {
        const { start, track } = s.preview;
        const elapsed = Math.min(track.at.at(-1)![0], (performance.now() - start) * motionSpeed(), slide.ms - 1);
        s.join = { elapsed, ...along(track, elapsed) };
        s.seq = next.frame.seq;
        slide.ms -= elapsed;
      }
      return plan;
    });
    if (s.preview?.seq !== msg.frame.seq) s.preview = undefined;
  }
  const { now, ms } = s.showing;
  useEffect(() => {
    if (ms === null) return;
    const timer = setTimeout(() => { s.showing.next(); redraw(); }, ms / motionSpeed());
    return () => clearTimeout(timer);
  }, [now.msg.frame.seq, now.step, ms]);
  useEffect(() => {
    if (!s.preview) return;
    const timer = setTimeout(() => { s.preview = undefined; redraw(); }, 1500);
    return () => clearTimeout(timer);
  }, [s.preview]);
  return {
    ...now, preview: s.preview, join: s.seq === now.msg.frame.seq && now.step === 'slide' ? s.join : undefined,
    launch(track) {
      if (motionOff()) return;
      s.preview = { seq: msg.frame.seq, start: performance.now(), track };
      redraw();
    },
    skip() { s.showing = new Showing(s.last); s.join = undefined; redraw(); },
  };
}

export function play(scene: CrokinoleScene, playback: Playback) {
  if (playback.step) scene.skip = playback.skip;
  if (scene.aiming) scene.launch = playback.launch;
  const preview = playback.preview;
  if (preview && scene.aiming) {
    const disc = scene.items.find(i => i.kind === 'disc' && i.mark === 'ready');
    if (disc) {
      disc.track = preview.track;
      const [, x, y] = preview.track.at.at(-1)!;
      disc.x = x - disc.w / 2;
      disc.y = y - disc.h / 2;
      scene.aiming = null;
    }
  }
  const join = playback.join;
  if (join && scene.sliding) {
    const shot = (playback.msg.frame.view as unknown as State).last!.shot;
    for (const i of scene.items) if (i.track) i.track = resume(i.track, join, i.id === shot.id);
    scene.sliding.offset = join.elapsed;
  }
  return scene;
}
