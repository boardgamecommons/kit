// Loaded Words' semantic presentation model: nine words in the middle, a team's scales on each side, and your team's tray. Both renderers
// (through art.ts) and the mirror read it. A word is one piece wherever it lies, so it travels from tray to pan.
import { SEAT_SHAPES, type Frame, type ToGame } from '@boardgamecommons/core';
import { choose, formatSeat, indexOf, type FigureSpot, type Item, type Label, type Scene } from '@boardgamecommons/presentation';
import type { Move, Result, Tip, View } from '../src/index.ts';
import { POINTS, TARGET, TEAMS } from '../src/score.ts';

export type Team = (typeof TEAMS)[number];
/** What a team and its scales are called on every player's screen: a room passes on only a name with numbers in it. */
export const plateOf = (team: Team) => `team:${TEAMS.indexOf(team)}`;
const scaleOf = (team: Team, row: number) => `scale:${TEAMS.indexOf(team)},${row}`;

export type Thing =
  /** A word on the table. `votes` are the tokens each team has put on it, and `off` says which teams have tried it. */
  | (Item & { kind: 'word'; word: string; mark: boolean; open: boolean; votes: [number, number]; off: [boolean, boolean] })
  /** A word in your team's tray, or on a pan. `heavy` is the pan that went down. */
  | (Item & { kind: 'slip'; word: string; open: boolean; heavy: boolean; own: Team | null })
  /** One weighing, or the place for one. `lean` is how far the beam tips, below 0 to the left. */
  | (Item & { kind: 'scale'; team: Team; lean: number; live: boolean; points: number; /** Yours to put a word on now. */ target: boolean })
  /** A way to tip the scales. */
  | (Item & { kind: 'notch'; tip: Tip; word: string; team: Team; open: boolean })
  | (Item & { kind: 'team'; team: Team; active: boolean })
  | (Item & { kind: 'seat'; team: Team; job: 'weigher' | 'loader' | null; active: boolean })
  | (Item & { kind: 'tray'; team: Team });
export interface WordsScene extends Scene<Thing> {
  narrow: boolean;
  /** What each team did last round, for celebrating it. */
  ended: { round: number; results: Record<string, Result> } | null;
}

export const INK: Record<Team, string> = { Brass: '#ffd482', Slate: '#a9d3f5' };
const TIPS: Tip[] = [-2, -1, 1, 2];
const other = (t: Team): Team => (t === 'Brass' ? 'Slate' : 'Brass');
const pts = (n: number) => `${n} point${n === 1 ? '' : 's'}`;

/** A weighing in words, heavy side first. */
export const weighed = (load: string, answer: string, tip: number): string => {
  const [down, up] = tip > 0 ? [answer, load] : [load, answer];
  return `${Math.abs(tip) === 2 ? 'much more' : 'a little more'} ${down} than ${up}`;
};

function status(f: Frame, v: View, step: string): string {
  if (f.outcome) return `Game over: ${v.scores.Brass > v.scores.Slate ? 'Brass' : 'Slate'} won.`;
  const mine = f.seat !== null && f.activeSeats.includes(f.seat);
  if (mine && v.phase === 'load') return 'Your turn: load a word on their scales.';
  if (mine && v.phase === 'weigh') return step === 'word' ? 'Your turn: answer with a word.' : 'Your turn: tip the scales.';
  if (mine) return 'Your turn: name your team’s word.';
  const left = f.activeSeats.map((s) => formatSeat(f, s));
  const who = left.length > 2 ? `${left.length} players` : left.join(' and ');
  return v.phase === 'load' ? `Waiting for ${who} to load…` : v.phase === 'weigh' ? `Waiting for ${who} to weigh…` : `Waiting for ${who} to name a word…`;
}

function lastWords(r: Result | undefined): string {
  if (!r) return '';
  if (r.right) return `✓ ${r.named} +${r.points}`;
  return r.word ? `✗ It was ${r.word}` : `✗ ${r.named}`;
}

export function model({ frame: f, pending }: ToGame, narrow: boolean, local: string | null = null): WordsScene {
  const v = f.view as unknown as View;
  const mine = f.seat === null ? null : ((v.teams[f.seat] as Team | undefined) ?? null);
  const watching = mine === null;
  const [W, H] = narrow ? [420, watching ? 560 : 724] : [1200, 566];
  const items: Thing[] = [];
  const labels: Label[] = [];
  const figures: FigureSpot[] = [];
  const active = f.seat !== null && f.activeSeats.includes(f.seat);
  // Your own team is always on the left.
  const sides: Team[] = mine === 'Slate' ? ['Slate', 'Brass'] : ['Brass', 'Slate'];

  const turn = `${v.round}:${v.phase}`;
  const weighing = active && v.phase === 'weigh';
  const c = choose<Extract<Move, { kind: 'weigh' }>>({ frame: f, pending: weighing ? pending : null }, weighing ? local : null, ['word', 'tip'], turn);
  const one = pending as { kind?: string; word?: string; tip?: number } | null;

  // The teams, their players and their scales.
  const col = narrow ? { w: 204, x: [4, 212], head: { y: 2, h: 44 }, scale: { y: 50, h: 58, gap: 2 }, feet: 272 } : { w: 316, x: [20, 864], head: { y: 10, h: 74 }, scale: { y: 90, h: 108, gap: 5 }, feet: 522 };
  sides.forEach((team, k) => {
    const x = col.x[k];
    const side = v.sides[team];
    const seats = v.seats.filter((s) => v.teams[s] === team);
    const said = lastWords(v.last?.[team]);
    items.push({ id: plateOf(team), kind: 'team', team, x, y: col.head.y, w: col.w, h: col.head.h, active: false, label: `${team}: ${pts(v.scores[team])} of ${TARGET}${said ? `. Last round: ${v.last![team].right ? `named ${v.last![team].named} for ${pts(v.last![team].points)}` : `named ${v.last![team].named}, wrong${v.last![team].word ? `; it was ${v.last![team].word}` : ''}`}` : ''}` });
    const at = narrow ? { name: 13, y: 15, second: 34 } : { name: 28, y: 35, second: 67 };
    labels.push(
      { id: `team:${team}`, x: x + (narrow ? 26 : 50), y: at.y, text: team, size: narrow ? 16 : 28, align: 'start', look: 'strong' },
      { id: `score:${team}`, x: x + col.w - (narrow ? 10 : 18), y: narrow ? 22 : 47, text: String(v.scores[team]), size: narrow ? 28 : 50, align: 'end', look: 'strong' },
    );
    if (said) labels.push({ id: `last:${team}`, x: x + (narrow ? 10 : 18), y: at.second, text: said, size: narrow ? 12 : 20, align: 'start', fit: col.w - (narrow ? 50 : 90) });

    for (let row = 0; row < POINTS.length; row++) {
      const y = col.scale.y + row * (col.scale.h + col.scale.gap);
      const done = side.weighings[row];
      const live = row === side.weighings.length && !f.outcome && v.phase !== 'name';
      // While you try a tip, your own beam leans with it.
      const trying = live && weighing && team === mine;
      const load = done?.load ?? (live ? side.load : null);
      const answer = done?.answer ?? (trying ? (c.picked.word ?? null) : null);
      const tip = done?.tip ?? (trying && c.whole ? c.picked.tip! : 0);
      const lean = tip;
      items.push({ id: scaleOf(team, row), kind: 'scale', team, x, y, w: col.w, h: col.scale.h, lean, live, points: POINTS[row], target: false, label: done ? `${team}, weighing ${row + 1}: ${weighed(done.load, done.answer, done.tip)}` : live ? `${team}, weighing ${row + 1}, for ${pts(POINTS[row])}: ${load ? `loaded with ${load}` : 'empty'}` : `${team}, weighing ${row + 1}, for ${pts(POINTS[row])}` });
      const slip = narrow ? { w: 82, h: 28 } : { w: 126, h: 46 };
      const drop = (narrow ? 5 : 10) * lean;
      [load, answer].forEach((word, pan) => {
        if (!word) return;
        const middle = x + (pan ? col.w - slip.w / 2 - (narrow ? 4 : 8) : slip.w / 2 + (narrow ? 4 : 8));
        items.push({ id: `pan:${team}:${row}:${pan}`, piece: `word:${word}`, from: plateOf(pan ? team : other(team)), kind: 'slip', word, open: false, heavy: pan ? tip > 0 : tip < 0, own: pan ? team : other(team), x: middle - slip.w / 2, y: y + col.scale.h * 0.4 - slip.h / 2 + (pan ? drop : -drop), ...slip, label: '' });
      });
    }

    const n = seats.length;
    const step = col.w / n;
    seats.forEach((seat, i) => {
      const name = formatSeat(f, seat);
      const job = f.outcome ? null : seat === side.weigher ? 'weigher' : seat === side.loader ? 'loader' : null;
      const mid = x + step * (i + 0.5);
      const size = Math.min(step - 2, narrow ? 42 : 84);
      const vote = v.votes[seat];
      items.push({ id: `seat:${seat}`, kind: 'seat', team, job, active: !f.outcome && f.activeSeats.includes(seat), x: mid - step / 2 + 1, y: col.feet - (narrow ? 38 : 74), w: step - 2, h: narrow ? 58 : 112, label: `${name}, ${team}${job === 'weigher' ? ', weighs' : job === 'loader' ? ', loads' : ''}${vote ? `, named ${vote}` : ''}` });
      figures.push({ seat, x: mid, y: col.feet, size, tone: team === 'Brass' ? '#c8963c' : '#5f87a8' });
      labels.push({ id: `name:${seat}`, x: mid, y: col.feet + (narrow ? 11 : 20), text: name, short: SEAT_SHAPES[v.seats.indexOf(seat) % SEAT_SHAPES.length], size: narrow ? 12 : 19, fit: step - 4 });
    });
  });

  // The nine words.
  const wide = watching ? { w: 160, h: 150, gap: 12, y: 40 } : { w: 158, h: 74, gap: 8, y: 10 };
  const grid = narrow ? { w: 133, h: 54, gap: 6, y: 304 } : wide;
  const left = W / 2 - (grid.w * 3 + grid.gap * 2) / 2;
  const marked = v.mark?.slice(v.mark.indexOf(':') + 1);
  const naming = active && v.phase === 'name';
  v.board.forEach((card, i) => {
    const mark = card.word === marked;
    const move = { kind: 'name', word: card.word };
    const moveIndex = naming ? indexOf(f.legalMoves, move) : undefined;
    const votes = TEAMS.map((t) => v.seats.filter((s) => v.teams[s] === t && v.votes[s] === card.word).length) as [number, number];
    const off = TEAMS.map((t) => card.off.includes(t)) as [boolean, boolean];
    const notes = [
      mark ? 'your team’s word' : '',
      ...TEAMS.flatMap((t, k) => [votes[k] ? `${votes[k]} named it for ${t}` : '', off[k] ? `${t} tried it` : '']),
    ].filter(Boolean);
    items.push({
      id: `word:${i}`, piece: `word:${card.word}`, kind: 'word', word: card.word, mark, open: moveIndex !== undefined, votes, off,
      x: left + (i % 3) * (grid.w + grid.gap), y: grid.y + Math.floor(i / 3) * (grid.h + grid.gap), w: grid.w, h: grid.h, raise: 6,
      ...(naming ? { move, moveIndex, about: 'Name the word your scales point to.' } : {}),
      selected: one?.kind === 'name' && one.word === card.word,
      label: [card.word, ...notes].join(', '), data: { word: card.word },
    });
  });

  // Your team's tray, and the notches while you weigh.
  if (mine && !f.outcome) {
    const tray = narrow ? { w: 133, h: 52, gap: 6, y: 520 } : { w: 158, h: 72, gap: 8, y: 288 };
    items.push({ id: 'tray', kind: 'tray', team: mine, x: left - (narrow ? 4 : 14), y: tray.y - (narrow ? 24 : 34), w: tray.w * 3 + tray.gap * 2 + (narrow ? 8 : 28), h: tray.h * 2 + tray.gap + (narrow ? 30 : 42), label: `${mine}’s tray` });
    labels.push({ id: 'tray', x: left + (narrow ? 4 : 0), y: tray.y - (narrow ? 12 : 16), text: `${mine}’s tray`, size: narrow ? 13 : 19, align: 'start' });
    const loading = active && v.phase === 'load';
    v.tray.forEach((word, i) => {
      if (c.picked.word === word) return;
      const at = { x: left + (i % 3) * (tray.w + tray.gap), y: tray.y + Math.floor(i / 3) * (tray.h + tray.gap) };
      const load = { kind: 'load', word };
      const tap = loading ? { move: load, moveIndex: indexOf(f.legalMoves, load), selected: one?.kind === 'load' && one.word === word } : weighing ? c.tap('word', word) : {};
      const open = loading || weighing;
      items.push({
        id: `tray:${word}`, piece: `word:${word}`, from: plateOf(mine), kind: 'slip', word, open, heavy: false, own: mine, ...at, w: tray.w, h: tray.h, raise: 8,
        ...tap, draggable: open, swing: true, onto: loading ? [scaleOf(other(mine), v.sides[other(mine)].weighings.length)] : [scaleOf(mine, v.sides[mine].weighings.length)],
        about: loading ? 'A word that fits everything, or nothing, tells them least.' : weighing ? 'Your word goes on the other pan.' : undefined,
        label: `${word}${loading ? ', load it' : weighing ? ', answer with it' : ''}`, data: { tray: word },
      });
    });
    const target = loading ? other(mine) : weighing ? mine : null;
    const pan = items.find((i) => i.kind === 'scale' && target && i.id === scaleOf(target, v.sides[target].weighings.length));
    if (pan?.kind === 'scale') [pan.dropTarget, pan.target] = [true, true];
    if (weighing && c.picked.word) {
      const [w, h, gap, y] = narrow ? [98, 60, 6, 656] : [116, 94, 8, 462];
      const load = v.sides[mine].load!;
      TIPS.forEach((tip, i) => {
        const x = W / 2 + (i - 2) * (w + gap) + gap / 2;
        const word = tip > 0 ? c.picked.word! : load;
        items.push({ id: `notch:${tip}`, kind: 'notch', tip, word, team: mine, open: true, x, y, w, h, raise: 0, ...c.tap('tip', tip), label: `${Math.abs(tip) === 2 ? 'Much more' : 'A little more'} ${word}`, data: { tip: String(tip) } });
      });
    }
  }

  return {
    width: W,
    height: H,
    narrow,
    status: status(f, v, c.field),
    badge: v.phase === 'over' ? `Round ${v.round}` : `Round ${v.round} · First to ${TARGET}`,
    confirmLabel: one?.kind === 'load' ? `Load ${one.word}` : one?.kind === 'name' ? `Name ${one.word}` : one?.kind === 'weigh' ? `Tip to ${one.tip! > 0 ? one.word : v.sides[mine!]?.load}` : undefined,
    items,
    labels,
    figures,
    ended: v.last && { round: v.round, results: v.last },
  };
}
