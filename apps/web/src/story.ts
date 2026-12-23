// The story of a finished game: how it was won, what swung it, each player's best moment and a picture of the final board.
// It is told from the replay's last frame as a spectator sees it, never from the player's own frame. The host serves no replay for an
// unfinished game or one with `publicReplay: false`, so those have no story.
import { plainNames, storyFrame, type Frame, type GameStory, type SeatId, type StoryAnswer, type StoryMoment, type ToFrame, type ToShell } from '@boardgamecommons/core';

/** A game on an older Kit doesn't know the question and says nothing. */
const ANSWER_MS = 8000;
const TEXT_MAX = 160;
const TURNS_MAX = 3;
const PICTURE_MAX_BYTES = 12_000_000;

export type Told = StoryAnswer & {
  /** What to call each seat in the story's text, as its picture does. */
  names: Record<SeatId, string>;
};

type Get = (method: 'GET', path: string) => Promise<any>;
type Port = Pick<MessagePort, 'postMessage' | 'addEventListener' | 'removeEventListener'>;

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

const isPicture = (p: unknown): p is Blob => p instanceof Blob && p.type === 'image/png' && p.size > 0 && p.size <= PICTURE_MAX_BYTES;

/** Asks the game frame on `port`, which must be open already. */
function ask(port: Port, frame: Frame, waitMs: number): Promise<StoryAnswer> {
  return new Promise((resolve) => {
    const done = (answer: StoryAnswer) => {
      clearTimeout(timer);
      port.removeEventListener('message', hear as EventListener);
      resolve(answer);
    };
    const hear = (e: MessageEvent<ToShell>) => {
      const m = e.data;
      if (m?.t === 'story' && m.seq === frame.seq) done({ story: readStory(m.story, frame), picture: isPicture(m.picture) ? m.picture : null });
    };
    const timer = setTimeout(() => done({ story: null, picture: null }), waitMs);
    port.addEventListener('message', hear as EventListener);
    port.postMessage({ t: 'story', frame } satisfies ToFrame);
  });
}

/** The story of table `tableId`, or null when the host keeps it private or can't be reached. The game is told nobody's name unless `named`
 * hands them over, which only the player who is sharing may do. */
export async function tellStory(o: { tableId: string; moves: number; port: Port; get: Get; named?: Record<SeatId, string>; waitMs?: number }): Promise<Told | null> {
  // No seat in the address: the host answers with what a spectator may see.
  const res = await o.get('GET', `/tables/${encodeURIComponent(o.tableId)}/replay/frame?move=${o.moves}`);
  if (!res || res.error || !res.frame) return null;
  const names = { ...plainNames(res.frame), ...o.named };
  const frame = storyFrame(res.frame, names);
  return frame && { ...(await ask(o.port, frame, o.waitMs ?? ANSWER_MS)), names };
}
