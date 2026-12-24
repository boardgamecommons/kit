// The men fixture's table: chessmen and draughtsmen on one board of maple and walnut, turned to face whoever is looking.
import type { ToGame } from '@boardgamecommons/core';
import { chessman, draughtsman, frame, inTray, mount, painted, recorded, squareBoard, squareMark, standing, steps, veneer, type Item, type Scene, type Shade, type SquareBoard, type SquareMark, type TableArt } from '@boardgamecommons/presentation';
import { chessmen } from '@boardgamecommons/presentation/men/chess';
import { draughtsmen } from '@boardgamecommons/presentation/men/draughts';
import { maple, walnut } from '@boardgamecommons/presentation/woods';
import { takes, type Kind, type Move } from '../src/board.ts';
import type { State } from '../src/index.ts';

type Thing = (Item & { kind: 'mark'; mark: SquareMark }) | (Item & { kind: 'man'; shade: Shade; as: Kind; crowned?: boolean }) | (Item & { kind: 'square' }) | (Item & { kind: 'choice'; shade: Shade; as: Kind });
type MenScene = Scene<Thing> & { board: SquareBoard };

const place = (square: string): [number, number] => [square.charCodeAt(0) - 97, 8 - Number(square[1])];
const SQUARES = Array.from({ length: 64 }, (_, i) => `${'abcdefgh'[i % 8]}${8 - (i >> 3)}`);

export function model({ frame: f, pending }: ToGame, narrow: boolean, local: string | null): MenScene {
  const s = f.view as unknown as State;
  const mine: Shade = f.seat !== null && f.seat === s.seats[1] ? 'black' : 'white';
  const b = squareBoard({ n: 8, narrow, on: 'squares', turned: mine === 'black' });
  const step = steps<Move>({ frame: f, pending }, local, (m) => ({ path: m.path, choice: m.to }));
  const box = (square: string) => b.box(...place(square));
  const marks: Thing[] = [];
  const mark = (square: string, mark: SquareMark) => marks.push({ id: `mark:${mark}:${square}`, kind: 'mark', ...box(square), label: '', mark });
  if (s.last.length && !step.from) mark(s.last[0], 'from'), mark(s.last[s.last.length - 1], 'to');
  if (step.at) mark(step.at, 'held');
  // What the man in hand has jumped over is lifted when the move is played.
  const lifted = step.path.length > 1 && step.from ? takes(s.board, { path: step.path }) : [];

  // Men further down the table stand in front.
  const men = Object.entries(s.board)
    .filter(([square]) => !lifted.includes(square))
    .map(([square, man]) => ({ square: square === step.from ? step.at! : square, man, hand: square === step.from }))
    .sort((p, q) => b.box(...place(p.square)).y - b.box(...place(q.square)).y || Number(p.hand) - Number(q.hand));
  const manAt = (square: string) => men.findLast((m) => m.square === square)?.man;
  const draw = (id: string, shade: Shade, as: Kind, square: { x: number; y: number; w: number; h: number }) => ({ id, kind: 'man' as const, ...(as === 'man' ? square : standing(square)), shade, as, label: '', stuff: 'wood' as const });
  const pieces: Thing[] = men.map(({ square, man, hand }) => ({
    ...draw(man.id, man.shade, man.kind, box(square)), draggable: step.lifts(square) || hand, onto: step.onto.map((to) => `square:${to}`), selected: hand, raise: 8,
  }));

  const squares: Thing[] = SQUARES.map((square) => {
    const tap = step.tap(square);
    const goes = step.goes(square) && !tap.selected;
    const man = manAt(square);
    if (goes) mark(square, s.board[square] && square !== step.from ? 'take' : 'go');
    return {
      id: `square:${square}`, kind: 'square', ...box(square), rest: box(square), data: { square }, dropTarget: step.goes(square), raise: 0,
      label: `${square}, ${man ? `${man.shade} ${man.kind}` : 'empty'}${goes ? (s.board[square] ? ', take it' : ', move here') : ''}`,
      brings: man && (step.lifts(square) || square === step.at) ? man.id : undefined,
      // Any other square is a move the rules refuse, in their own words.
      ...(tap.select || tap.move ? tap : step.from ? { move: { path: [step.from, square] } } : {}),
    };
  });

  const trays = (['white', 'black'] as const).flatMap((shade) => {
    const gone = s.taken.filter((m) => m.shade === shade);
    return inTray(b.trays[shade === mine ? 'rival' : 'you'], gone.length, narrow ? 40 : 52).map((spot, i) => draw(gone[i].id, shade, gone[i].kind, { x: spot.x, y: spot.y, w: spot.w, h: spot.h }));
  });
  const [cx] = step.choices.length ? b.centre(...place(step.at!)) : [0];
  const wide = b.cell * 1.3;
  const left = Math.max(b.x, Math.min(b.x + b.size - wide * step.choices.length, cx - (wide * step.choices.length) / 2));
  const choices: Thing[] = step.choices.map(({ choice, tap }, i) => ({ id: `choice:${choice}`, kind: 'choice', x: left + i * wide, y: b.y + b.size / 2 - wide / 2, w: wide, h: wide, label: `Becomes a ${choice}`, shade: mine, as: choice as Kind, raise: 6, ...tap }));
  return {
    width: b.width, height: b.height, board: b, status: f.outcome ? 'The game is over' : step.choices.length ? 'Choose what it becomes' : step.from ? 'Choose where it goes' : 'Move a man',
    confirmLabel: step.whole ? `Move to ${step.at}` : undefined, items: [...marks, ...pieces, ...trays, ...squares, ...choices],
  };
}

const art: TableArt<MenScene> = {
  surface: { material: 'felt', tint: '#17463a' },
  boardKey: (s) => String(s.width),
  board(g, s, p) {
    const { x, y, size, cell } = s.board;
    const rim = s.width === 420 ? 6 : 26;
    for (let i = 0; i < 64; i++) {
      const dark = (i + (i >> 3)) % 2 === 1;
      g.fillStyle = p.contrast ? (dark ? '#6a6a6a' : '#d8d8d8') : veneer(g, p, dark ? walnut : maple, { material: dark ? 'walnut' : 'oak', tint: dark ? '#7d5236' : '#dfba87', size: 400 });
      g.fillRect(x + (i % 8) * cell, y + (i >> 3) * cell, cell + 0.5, cell + 0.5);
      if (dark && !p.contrast) (g.fillStyle = 'rgba(196, 138, 92, 0.28)'), g.fillRect(x + (i % 8) * cell, y + (i >> 3) * cell, cell, cell);
    }
    frame(g, x - rim, y - rim, size + rim * 2, size + rim * 2, { width: rim, radius: rim * 0.6, tint: '#5b3a26' }, p);
  },
  height: (i) => (i.kind === 'man' ? (i.as === 'man' ? 2 : 1.6) : i.kind === 'choice' ? 3 : 0),
  cut: (i) => i.kind === 'man',
  look: (i) => (i.kind === 'man' ? `${i.as}:${i.shade}:${i.w}` : i.kind === 'mark' ? `${i.mark}:${i.w}` : i.kind === 'choice' ? `choice:${i.as}:${i.shade}:${i.w}:${i.selected}` : 'square'),
  piece(g, i, p) {
    if (i.kind === 'mark') return squareMark(g, i.w, i.h, i.mark, p);
    if (i.kind === 'square') return;
    if (i.kind === 'choice') {
      g.beginPath();
      g.roundRect(0, 0, i.w, i.h, 12);
      g.fillStyle = p.contrast ? '#8a8a8a' : '#e8d3ab';
      g.fill();
      if (i.selected) squareMark(g, i.w, i.h, 'held', p);
      g.translate(i.w * 0.05, i.h * 0.08);
      return chessman(g, i.w * 0.9, i.h * 0.9, { kind: i.as === 'man' ? 'pawn' : i.as, shade: i.shade, pictures: chessmen }, p);
    }
    if (i.as === 'man') return draughtsman(g, i.w, i.h, { shade: i.shade, pictures: draughtsmen }, p);
    chessman(g, i.w, i.h, { kind: i.as, shade: i.shade, pictures: chessmen }, p);
  },
};

recorded('wood', () => import('@boardgamecommons/presentation/recorded/wood'));
mount({ model, ...painted(art), board: 'Board of men' });
