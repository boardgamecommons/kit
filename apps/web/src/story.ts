// The story of a finished game: how it was won, what swung it, each player's best moment and a picture of the final board.
// It is told from the replay's last frame as a spectator sees it, never from the player's own frame. The host serves no replay for an
// unfinished game or one with `publicReplay: false`, so those have no story.
import { plainNames, storyFrame, type Frame, type GameStory, type SeatId, type StoryAnswer, type StoryMoment, type ToFrame, type ToShell } from '@boardgamecommons/core';
import { openStoryFrame, type GamePage, type OpenGame } from './story-frame.ts';

/** How long the game has to load and answer. A game on an older Kit doesn't know the question and says nothing. */
const ANSWER_MS = 15_000;
const TEXT_MAX = 160;
const TURNS_MAX = 3;
const PICTURE_MAX_BYTES = 12_000_000;
/** The most pixels along one side. A small file can hold a picture that takes gigabytes to open. */
const PICTURE_MAX_SIDE = 2400;

export type Told = StoryAnswer & {
  /** What to call each seat in the story's text, as its picture does. */
  names: Record<SeatId, string>;
};

type Get = (method: 'GET', path: string) => Promise<any>;

/** One line of plain text from a game, or null. Games are not trusted to keep it short. */
function line(raw: unknown): string | null {
  if (typeof raw !== 'string') return null;
  const text = raw.replace(/[\p{Cc}\p{Cf}\s]+/gu, ' ').trim();
  return text && text.length <= TEXT_MAX ? text : null;
}

/** Checks a game's answer. Whatever is malformed is left out: the result itself never comes from here. */
export function readStory(raw: unknown, frame: Frame): GameStory | null {
  const s = raw as Partial<GameStory> | null;
  const how = line(s?.how);
  if (!s || !how) return null;
  const played = new Set(frame.log.map((e) => e.seq));
  const moment = (m: StoryMoment | undefined): StoryMoment[] => {
    const text = line(m?.text);
    return text && played.has(m!.seq) ? [{ seq: m!.seq, text }] : [];
  };
  return {
    how,
    turns: Array.isArray(s.turns) ? s.turns.flatMap(moment).slice(0, TURNS_MAX) : [],
    best: Object.fromEntries(frame.seats.flatMap((seat) => (s.best && Object.hasOwn(s.best, seat) ? moment(s.best[seat]).map((m) => [seat, m]) : []))),
  };
}

/** A game's picture, or null unless it is a PNG of a sensible size by its own header, which is read before anything decodes it. */
export async function readPicture(raw: unknown): Promise<Blob | null> {
  if (!(raw instanceof Blob) || raw.type !== 'image/png' || raw.size > PICTURE_MAX_BYTES) return null;
  const head = new DataView(await raw.slice(0, 24).arrayBuffer());
  // The signature, then the IHDR chunk, which always comes first: its length, its name, the width and the height.
  if (head.byteLength < 24 || head.getUint32(0) !== 0x89504e47 || head.getUint32(4) !== 0x0d0a1a0a || head.getUint32(12) !== 0x49484452) return null;
  const sides = [head.getUint32(16), head.getUint32(20)];
  return sides.every((n) => n > 0 && n <= PICTURE_MAX_SIDE) ? raw : null;
}

/** Asks a game opened for this one question, and closes it whatever comes of it. */
async function ask(game: OpenGame, frame: Frame, waitMs: number): Promise<StoryAnswer> {
  let timer: ReturnType<typeof setTimeout>;
  const late = new Promise<null>((resolve) => (timer = setTimeout(resolve, waitMs, null)));
  const answer = game.port.then((port) => new Promise<StoryAnswer>((resolve) => {
    port.addEventListener('message', ((e: MessageEvent<ToShell>) => {
      if (e.data?.t === 'story') resolve(e.data);
    }) as EventListener);
    port.postMessage({ t: 'story', frame } satisfies ToFrame);
  }));
  try {
    const raw = await Promise.race([answer, late]);
    return { story: readStory(raw?.story, frame), picture: await readPicture(raw?.picture) };
  } finally {
    clearTimeout(timer!);
    game.close();
  }
}

/** The story of table `tableId`, or null when the host keeps it private or can't be reached. The game is told nobody's name unless `named`
 * hands them over, which only the player who is sharing may do. Every call opens the game afresh, so nothing carries from one to the next. */
export async function tellStory(o: {
  tableId: string; moves: number; game: GamePage; get: Get; named?: Record<SeatId, string>; waitMs?: number;
  open?: (game: GamePage) => OpenGame | null;
}): Promise<Told | null> {
  // No seat in the address: the host answers with what a spectator may see.
  const res = await o.get('GET', `/tables/${encodeURIComponent(o.tableId)}/replay/frame?move=${o.moves}`);
  if (!res || res.error || !res.frame) return null;
  const names = { ...plainNames(res.frame), ...o.named };
  const frame = storyFrame(res.frame, names);
  const game = frame && (o.open ?? openStoryFrame)(o.game);
  return game && { ...(await ask(game, frame, o.waitMs ?? ANSWER_MS)), names };
}
