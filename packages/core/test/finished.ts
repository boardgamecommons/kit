// A whole match played by bots from a fixed seed, and the frame its story is told from: what the replay gives a spectator.
import { hostOf, playBots, startMatch, storyFrame, type Frame, type Game, type GameEvent, type LogEntry, type MatchInit, type MatchRecord, type OptionValues } from '../src/index.ts';
import { createRoomReplay } from '../src/room.ts';

export async function finished(game: unknown, players: number, seed: string, options?: OptionValues): Promise<{ rec: MatchRecord; frame: Frame }> {
  const host = hostOf(game as Game);
  const seats = Array.from({ length: players }, (_, i) => `s${i}`);
  const rec = await playBots(host, await startMatch(host, { version: 'test', seats, bots: seats, seed, options }));
  const { frame } = await createRoomReplay(rec, { s0: 'Priya' }).frameAt(host, rec.log.length, null);
  return { rec, frame: storyFrame(frame)! };
}

/** Plays a match again and returns what `frame` gives away of it: a private event, or a card or tile in a hidden place while a move was made
 * that the frame's log names for that move. `looked` is how many secrets it looked for. */
export async function givenAway(game: unknown, init: MatchInit, log: LogEntry[], frame: Frame): Promise<{ found: string[]; looked: number }> {
  const host = hostOf(game as Game);
  const text = JSON.stringify(frame);
  const told = new Map(frame.log.map((e) => [e.seq, JSON.stringify(e.events)]));
  const found: string[] = [];
  let looked = 0;
  let state = await host.setup(init.seats, `${init.seed}:setup`, init.options);
  for (const e of log) {
    const before = await host.secrets!(state, null);
    let events: GameEvent[] = [];
    if (e.kind === 'abandon') state = await host.abandon(state, e.seat);
    else {
      const res = await host.apply(state, e.seat, e.move, `${init.seed}:move:${e.seq}`);
      if (!res.ok) throw new Error(res.error);
      ({ state, events } = res);
    }
    for (const { visibleTo, ...ev } of events) {
      if (!visibleTo) continue;
      looked++;
      if (text.includes(JSON.stringify(ev).slice(1, -1))) found.push(`${e.seq}: ${ev.type}`);
    }
    const after = new Set(await host.secrets!(state, null));
    for (const id of before) {
      if (!after.has(id) || JSON.stringify(e.kind === 'abandon' ? null : e.move).includes(JSON.stringify(id))) continue;
      looked++;
      if (told.get(e.seq)?.includes(JSON.stringify(id))) found.push(`${e.seq}: ${id}`);
    }
  }
  return { found, looked };
}
