// The image a player shares after a game: the final board as the game painted it, with the result under it.
import { withNames, type SeatId } from '@boardgamecommons/core';
import type { sideResult } from './match-summary.ts';
import type { Told } from './story.ts';

const BAND = 150;
const PAD = 40;
const COLOURS = { band: '#16181b', ink: '#f1eee8', soft: '#b9b3aa' };
const FONT = 'system-ui, -apple-system, "Segoe UI", Roboto, sans-serif';

type Side = ReturnType<typeof sideResult>;

/** "Player 2 won", in the names the picture uses, or "Red won" for a team. */
export function resultLine(winners: readonly SeatId[], names: Record<SeatId, string>, side?: Side): string {
  if (side) return `${side.who} ${side.won ? 'won' : 'lost'}`;
  const who = winners.map((s) => names[s] ?? 'A player');
  if (!who.length) return 'Nobody won';
  if (who.length > 3) return `${who.length} players won`;
  return `${who.length > 1 ? `${who.slice(0, -1).join(', ')} and ${who.at(-1)}` : who[0]} won`;
}

function fit(g: CanvasRenderingContext2D, text: string, width: number): string {
  if (g.measureText(text).width <= width) return text;
  const letters = [...text];
  while (letters.length && g.measureText(`${letters.join('')}…`).width > width) letters.pop();
  return `${letters.join('').trimEnd()}…`;
}

/** Null when the game gave no picture, or one that can't be read. Only its pixels go into the image, never its file. */
export async function shareImage(o: { told: Told; winners: readonly SeatId[]; side?: Side; gameName: string }): Promise<Blob | null> {
  const { story, picture, names } = o.told;
  const board = picture && (await createImageBitmap(picture).catch(() => null));
  if (!board) return null;
  const canvas = document.createElement('canvas');
  [canvas.width, canvas.height] = [board.width, board.height + BAND];
  const g = canvas.getContext('2d')!;
  g.fillStyle = COLOURS.band;
  g.fillRect(0, 0, canvas.width, canvas.height);
  g.drawImage(board, 0, 0);
  board.close();
  g.textBaseline = 'middle';
  g.textAlign = 'right';
  g.fillStyle = COLOURS.soft;
  g.font = `600 26px ${FONT}`;
  const game = fit(g, o.gameName, canvas.width * 0.35);
  g.fillText(game, canvas.width - PAD, canvas.height - BAND + 54);
  const room = canvas.width - PAD * 3 - g.measureText(game).width;
  g.textAlign = 'left';
  g.fillStyle = COLOURS.ink;
  g.font = `700 40px ${FONT}`;
  g.fillText(fit(g, resultLine(o.winners, names, o.side), room), PAD, canvas.height - BAND + 54);
  if (story) {
    g.fillStyle = COLOURS.soft;
    g.font = `400 26px ${FONT}`;
    g.fillText(fit(g, withNames(story.how, names), canvas.width - PAD * 2), PAD, canvas.height - BAND + 106);
  }
  return new Promise((resolve) => canvas.toBlob(resolve, 'image/jpeg', 0.92));
}
