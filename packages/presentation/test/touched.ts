// Plays a whole game with bots and presses on everything each player can see, on a wide screen and on a phone. It returns what other players
// would have been told that they should not have been. `looked` is how many private things and choices it pressed on,
// and `unread` the names a room would drop, so that nobody is shown the touch.
import { act, botMove, frameFor, hostOf, startMatch, type Frame, type Game, type Json, type SeatId, type ToGame } from '@boardgamecommons/core';
import { readHand } from '@boardgamecommons/core/room';
import { spotOf, startsAt, touchAt, type TouchTable } from '../src/hands/touch.ts';
import type { Scene } from '../src/scene.ts';

export interface TouchedGame {
  game: unknown;
  players: number;
  seed: string;
  model(msg: ToGame, narrow: boolean, local: string | null): Scene;
  touch(scene: Scene, frame: Frame): TouchTable;
  /** True for an item nobody else may learn was touched, whoever's turn it is. Worked out apart from the game's own list on purpose. */
  secret(item: any): boolean;
  /** Stop after this many moves. */
  moves?: number;
}

export async function touched(o: TouchedGame): Promise<{ told: string[]; looked: number; shared: Set<string>; unread: Set<string> }> {
  const host = hostOf(o.game as Game);
  const seats = Array.from({ length: o.players }, (_, i) => `s${i}`);
  let rec = await startMatch(host, { version: 'test', seats, bots: seats, seed: o.seed });
  const told: string[] = [];
  const shared = new Set<string>();
  const unread = new Set<string>();
  let looked = 0;
  for (let n = 0; n < (o.moves ?? 1000); n++) {
    const status = await host.status(rec.state);
    const seat = status.activeSeats[0];
    const move = status.outcome ? null : await botMove(host, rec, seat);
    const frames = new Map<SeatId | null, Frame>();
    for (const s of [...seats, null]) frames.set(s, await frameFor(host, rec, s));
    const viewsOn = (narrow: boolean) => new Map([...frames].map(([s, frame]) => {
      // The player about to move has chosen a move and not confirmed it, which nobody else may know either.
      const scenes = [null, ...(s === seat ? [move] : [])].map((pending: Json) => o.model({ t: 'frame', frame, pending } as ToGame, narrow, null));
      return [s, scenes.map((scene) => ({ scene, table: o.touch(scene, frame) }))] as const;
    }));
    const layouts = [viewsOn(false), viewsOn(true)];
    const isChoice = (i: any) => i.moveIndex !== undefined || i.select !== undefined || i.selected;
    for (const [k, views] of layouts.entries())
      for (const s of seats)
        for (const { scene, table } of views.get(s)!) {
          const where = `${o.seed} seq ${rec.seq} ${s}${k ? ' phone' : ''}`;
          for (const i of scene.items) {
            if (!isChoice(i) && !o.secret(i)) continue;
            looked++;
            for (const [u, v] of [[0.5, 0.5], [0.02, 0.02], [0.98, 0.02], [0.02, 0.98], [0.98, 0.98]]) {
              const at = touchAt(table, s, i.x + i.w * u, i.y + i.h * v);
              if (at) told.push(`${where}: ${i.id} as ${JSON.stringify(at)}`);
            }
          }
          for (let x = 5; x < scene.width; x += scene.width / 30)
            for (let y = 5; y < scene.height; y += scene.height / 22) {
              const at = touchAt(table, s, x, y);
              if (startsAt(table, s, x, y) && !at) told.push(`${where}: a gesture starts at ${x},${y}, which is private`);
              if (!at) continue;
              // A room passes on only what it can read, so a name of any other shape would reach nobody.
              if ('on' in at && !readHand({ t: 'touch', at })) unread.add(at.on);
              if ('on' in at) shared.add(at.on.split(':')[0]);
              // Whatever is shared, everyone else can already see, on a screen of either shape. Bare table never lands on something private
              // or open to choose there, which would look like pointing at a move.
              for (const [j, theirs] of layouts.entries())
                for (const other of [...seats, null]) {
                  if (other === s) continue;
                  const view = theirs.get(other)![0];
                  const spot = spotOf(view.table, s, at);
                  const who = `${other ?? 'a spectator'}${j ? ' on a phone' : ''}`;
                  if (!spot) told.push(`${where}: ${JSON.stringify(at)} is not on the table of ${who}`);
                  else if (!('on' in at)) {
                    const hit = view.scene.items.find((i: any) => (isChoice(i) || o.secret(i)) && spot.x > i.x && spot.y > i.y && spot.x < i.x + i.w && spot.y < i.y + i.h);
                    if (hit) told.push(`${where}: bare table lands on ${hit.id} for ${who}`);
                  }
                }
            }
        }
    if (move === null) break;
    const res = await act(host, rec, seat, { kind: 'move', move });
    if (!res.ok) throw new Error(res.error);
    rec = res.rec;
  }
  return { told, looked, shared, unread };
}
