// The figures at the table's seats. They show only what the frame says: whose turn it is, who just played, who won.
// Screen readers have the seats' own labels, so nothing here speaks.
import { figureOf, SEAT_SHAPES, type FigureId, type Frame, type SeatId } from '@boardgamecommons/core';
import { useEffect, useRef, type CSSProperties } from 'react';
import type { FigureSpot, Scene } from '../scene.ts';
import { Figure, type FigureState, type Point } from './rig.ts';
import { actsBetween, perform, seated, stateOf, takeSeat } from './seats.ts';
import { woodcuts } from './woodcuts.ts';

function Seat({ spot, scene, id, place, bot, state, towards }: { spot: FigureSpot; scene: Scene; id: FigureId; place: number; bot: boolean; state: FigureState; towards: () => Point | null }) {
  const ref = useRef<HTMLDivElement>(null);
  const figure = useRef<Figure>(null);
  const { seat } = spot;
  const make = woodcuts[id];
  // A piece with a front looks in at the table.
  const flip = Boolean(make.faces) && spot.x < scene.width / 2;
  useEffect(() => {
    const made = new Figure(ref.current!, make, { seat: place, bot, flip });
    figure.current = made;
    const leave = takeSeat(seat, (act, at) => made.perform(act, { towards: at }), (level) => made.talk(level));
    return () => {
      leave();
      made.remove();
    };
  }, [seat, make, place, bot, flip]);
  useEffect(() => {
    figure.current!.set(state);
    figure.current!.look(towards());
  });
  const style = { left: `${(spot.x / scene.width) * 100}%`, top: `${(spot.y / scene.height) * 100}%`, width: `${(spot.size / scene.width) * 100}%`, '--tone': spot.tone ?? `var(--bgc-seat-${place % SEAT_SHAPES.length})` };
  return <div ref={ref} className="figure" data-figure={id} data-seat={seat} style={style as CSSProperties} />;
}

export function Figures({ scene, frame }: { scene: Scene; frame: Frame }) {
  const ref = useRef<HTMLDivElement>(null);
  const before = useRef<Frame | null>(null);
  const spots = scene.figures!.filter((s) => seated(frame, s.seat));
  /** A point of the Scene on the page. */
  const page = (x: number, y: number): Point => {
    const r = ref.current!.getBoundingClientRect();
    return { x: r.left + (x / scene.width) * r.width, y: r.top + (y / scene.height) * r.height };
  };
  const middle = () => page(scene.width / 2, scene.height / 2);
  // Everyone looks at whoever is to move; that player looks at the table.
  const watched = (seat: SeatId): Point | null => {
    const mover = !frame.outcome && spots.find((s) => frame.activeSeats.includes(s.seat));
    if (!mover) return null;
    return mover.seat === seat ? middle() : page(mover.x, mover.y - mover.size / 2);
  };
  useEffect(() => {
    for (const [seat, act] of actsBetween(before.current, frame)) perform(seat, act, { towards: middle() });
    before.current = frame;
  }, [frame]);
  return (
    <div ref={ref} className="figures" aria-hidden="true">
      {spots.map((s) => (
        <Seat key={s.seat} spot={s} scene={scene} id={figureOf(frame.seats, s.seat, frame.figures)} place={frame.seats.indexOf(s.seat)} bot={frame.bots.includes(s.seat)} state={stateOf(frame, s.seat)} towards={() => watched(s.seat)} />
      ))}
    </div>
  );
}
