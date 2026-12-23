// A whole match played by bots from a fixed seed, and the frame its story is told from: what the replay gives a spectator.
import { hostOf, playBots, startMatch, storyFrame, type Frame, type Game, type MatchRecord, type OptionValues } from '../src/index.ts';
import { createRoomReplay } from '../src/room.ts';

export async function finished(game: unknown, players: number, seed: string, options?: OptionValues): Promise<{ rec: MatchRecord; frame: Frame }> {
  const host = hostOf(game as Game);
  const seats = Array.from({ length: players }, (_, i) => `s${i}`);
  const rec = await playBots(host, await startMatch(host, { version: 'test', seats, bots: seats, seed, options }));
  const { frame } = await createRoomReplay(rec, { s0: 'Priya' }).frameAt(host, rec.log.length, null);
  return { rec, frame: storyFrame(frame)! };
}
