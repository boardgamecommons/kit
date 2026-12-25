// Matches stored with the Kit as it was before teams, dice rolls the kernel notices, and shared wins. replay-corpus.test.ts plays each one again.
// `node packages/core/test/corpus.ts` adds a match for any setup below that has none. A stored match that stops replaying is a table
// somebody can no longer finish, so never change one to make the test pass. Only when a Reference game's own rules change on purpose is its match
// taken out and recorded again.
import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { act, createRng, frameFor, hostOf, sha256Hex, startMatch, stateHash, type Game, type GameHost, type Json, type MatchRecord, type OptionValues, type SeatId } from '../src/index.ts';

export interface Stored {
  game: string;
  seats: SeatId[];
  seed: string;
  options?: OptionValues;
  /** Who moved, and what. */
  log: [SeatId, Json][];
  hash: string;
  /** A hash of the whole frame each seat and then a spectator ends with. */
  frames: string[];
}

const file = new URL('./corpus.json', import.meta.url);
export const corpus = (): Stored[] => (existsSync(file) ? JSON.parse(readFileSync(file, 'utf8')) : []);
export const rulesOf = async (game: string): Promise<GameHost> => hostOf((await import(`../../games/${game}/src/index.ts`)).default as Game);
export const framesOf = async (host: GameHost, rec: MatchRecord): Promise<string[]> => {
  const out: string[] = [];
  for (const seat of [...rec.seats, null]) out.push(stateHash((await frameFor(host, rec, seat)) as unknown as Json));
  return out;
};
export const start = (host: GameHost, m: Pick<Stored, 'seats' | 'seed' | 'options'>) => startMatch(host, { version: 'corpus@1.0.0+0', seats: m.seats, bots: [], seed: m.seed, options: m.options });

const SETUPS: [game: string, seats: number, options?: OptionValues][] = [
  ['hearts', 4], ['hearts', 4, { passing: false }], ['hex', 2], ['hex', 2, { size: 7 }], ['terraces', 2], ['terraces', 3], ['terraces', 4], ['go', 2], ['reversi', 2], ['chess', 2],
  ['backgammon', 2, { length: 'to3', cube: true }],
  ['spades', 4], ['cribbage', 2], ['cribbage', 3], ['cribbage', 4], ['cribbage', 2, { muggins: true }],
  ['euchre', 4], ['euchre', 4, { stick: true, target: 'five' }], ['crokinole', 2, { rounds: 2 }], ['crokinole', 3, { rounds: 2 }], ['crokinole', 4, { rounds: 2 }],
  ['draughts', 2], ['draughts', 2, { rules: 'international' }],
  ['dominoes', 2], ['dominoes', 3, { rules: 'block', nine: true }], ['dominoes', 4, { rules: 'fives', pairs: true }], ['oh-hell', 3], ['oh-hell', 7], ['oh-hell', 5, { order: 'up', most: 'five', scoring: 'misses', hook: false }],
  ['five-hundred', 4], ['five-hundred', 3], ['five-hundred', 4, { misere: false }],
  // New ones go last: each match's seed is its place here.
  ['shogi', 2], ['xiangqi', 2],
  ['bridge', 4], ['bridge', 4, { scoring: 'rubber' }],
  ['millrace', 1, { valley: 7, level: 2 }], ['millrace', 3, { valley: 10, level: 4 }], ['millrace', 4],
  ['gin-rummy', 2], ['gin-rummy', 2, { target: 50, oklahoma: true }],
];
const MOVES = 260;

if (import.meta.main) {
  const have = corpus();
  for (const [n, [game, count, options]] of SETUPS.entries()) {
    const seed = sha256Hex(`corpus:${n}`);
    if (have.some((m) => m.seed === seed)) continue;
    const host = await rulesOf(game);
    const seats = Array.from({ length: count }, (_, i) => `s${i}`);
    const pick = createRng(`corpus-picks:${n}`);
    let rec = await start(host, { seats, seed, options });
    while (rec.log.length < MOVES) {
      const { activeSeats, outcome } = await host.status(rec.state);
      if (outcome) break;
      const seat = activeSeats[pick.int(activeSeats.length)];
      // In chess and its relatives, a player may give up on any turn, and in some agree a draw, which would store a match of a few moves.
      const legalMoves = (await host.view(rec.state, seat)).legalMoves.filter((m) => !['chess', 'shogi', 'xiangqi'].includes(game) || ['move', 'drop'].includes((m as { kind: string }).kind));
      const res = await act(host, rec, seat, { kind: 'move', move: legalMoves[pick.int(legalMoves.length)] });
      if (!res.ok) throw new Error(`${game}: ${res.error}`);
      rec = res.rec;
    }
    have.push({ game, seats, seed, ...(options ? { options } : {}), log: rec.log.map((e) => [e.seat, e.move]), hash: stateHash(rec.state), frames: await framesOf(host, rec) });
    console.log(`${game} for ${count}: ${rec.log.length} moves`);
  }
  writeFileSync(file, `[\n${have.map((m) => JSON.stringify(m)).join(',\n')}\n]\n`);
}
