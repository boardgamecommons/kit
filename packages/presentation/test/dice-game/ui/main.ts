// The dice fixture's table: a tray of five dice, a cup that rolls them, and a line to put kept ones behind.
import type { ToGame } from '@boardgamecommons/core';
import { die, frame, indexOf, mount, outline, painted, recorded, type Item, type Scene, type TableArt, veneer } from '@boardgamecommons/presentation';
import { walnut } from '@boardgamecommons/presentation/woods';
import type { State } from '../src/index.ts';

type Thing = (Item & { kind: 'die' }) | (Item & { kind: 'button' });
type DiceScene = Scene<Thing>;

function model({ frame: f, pending }: ToGame, narrow: boolean): DiceScene {
  const s = f.view as unknown as State;
  const [width, height] = narrow ? [420, 640] : [1000, 600];
  const size = narrow ? 54 : 100;
  const gap = narrow ? 66 : 150;
  const chosen = JSON.stringify(pending);
  const action = (move: { kind: 'roll' | 'stop' }, at: number, label: string): Thing => ({
    id: move.kind, kind: 'button', x: width / 2 - 150 + at * 160, y: height - 90, w: 140, h: 60, label, move, moveIndex: indexOf(f.legalMoves, move), selected: chosen === JSON.stringify(move),
  });
  return {
    width, height, status: f.outcome ? 'The dice are down' : 'Roll, keep what you like, then stop',
    items: [
      ...s.dice.map((d, i): Thing => {
        const move = { kind: 'keep' as const, die: i };
        return {
          id: `die:${i}`, kind: 'die', x: width / 2 + (i - 2) * gap - size / 2, y: height * (d.kept ? 0.58 : 0.26), w: size, h: size, tilt: d.kept ? 0 : [-9, 6, -3, 11, -6][i],
          face: d.value, rolled: d.rolls, label: d.value ? `Die ${i + 1}: ${d.value}${d.kept ? ', kept' : ''}` : `Die ${i + 1}: not rolled`,
          data: { die: String(i), face: String(d.value), rolls: String(d.rolls) }, move, moveIndex: indexOf(f.legalMoves, move), selected: chosen === JSON.stringify(move),
        };
      }),
      action({ kind: 'roll' }, 0, 'Roll'),
      action({ kind: 'stop' }, 1, 'Stop'),
    ],
    labels: [['roll', 'Roll'], ['stop', 'Stop']].map(([id, text], i) => ({ id, text, x: width / 2 - 80 + i * 160, y: height - 60, look: 'strong' as const, size: 20 })),
  };
}

const art: TableArt<DiceScene> = {
  surface: { material: 'felt', tint: '#17463a' },
  board(g, s, p) {
    // Green until the picture arrives, so the test can tell them apart. A real game would match the wood.
    g.fillStyle = veneer(g, p, walnut, { material: 'walnut', tint: '#17463a', size: 300 });
    g.fillRect(s.width * 0.05, s.height * 0.09, s.width * 0.9, s.height * 0.7);
    frame(g, s.width * 0.04, s.height * 0.08, s.width * 0.92, s.height * 0.72, {}, p);
  },
  height: (i) => (i.kind === 'die' ? 3 : 1),
  piece(g, i, p) {
    if (i.moveIndex !== undefined || i.selected) outline(g, i.w, i.h, { radius: i.w * 0.2, state: i.selected ? 'chosen' : 'legal' }, p);
    if (i.kind === 'die') return die(g, i.w, i.h, { face: i.face ?? 0 }, p);
    g.beginPath();
    g.roundRect(0, 0, i.w, i.h, 12);
    g.fillStyle = p.contrast ? (p.dark ? '#000000' : '#ffffff') : p.material('walnut');
    g.fill();
  },
};

recorded('dice', () => import('@boardgamecommons/presentation/recorded/dice'));
mount({ model, ...painted(art), board: 'Dice tray' });
