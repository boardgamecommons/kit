// The Chess table: where everything lies, what a square says, how a move is made in taps, which way up the board is, and what is shared.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { join } from 'node:path';
import { createRng, type Frame } from '@boardgamecommons/core';
import { touched } from '../../../presentation/test/touched.ts';
import { loadUi } from '../../hex/test/load-model.ts';
import rules from '../src/index.ts';

const game = rules as any;
const [{ model }, { touch }] = await Promise.all(['model', 'touch'].map((f) => loadUi(join(import.meta.dirname, `../ui/${f}.ts`))));
const rng = createRng('ui');
const seats = ['s0', 's1'];
const go = (text: string) => ({ kind: 'move', from: text.slice(0, 2), to: text.slice(2, 4), ...(text[4] ? { becomes: 'queen' } : {}) });

function table(moves: (string | object)[] = [], seat: string | null = 's0', change: object = {}): Frame {
  let s: any = { ...game.setup({ seats, rng }), ...change };
  const log = moves.map((m, i) => {
    const mover = s.toMove;
    const res = game.applyMove(s, mover, typeof m === 'string' ? go(m) : m, rng);
    assert.ok(res.ok, res.error);
    s = res.state;
    return { seq: i + 1, seat: mover, events: res.events };
  });
  const legalMoves = seat === null ? [] : game.getLegalMoves(s, seat);
  return { view: game.projectView(s, seat), seats, seat, activeSeats: game.activeSeats(s), legalMoves, log, bots: [], seatNames: { s1: 'Alex' }, outcome: game.outcome(s), seq: moves.length } as unknown as Frame;
}
const show = (frame: Frame, local: string | null = null, pending: unknown = null, narrow = false) => model({ t: 'frame', frame, pending }, narrow, local);
const item = (scene: any, id: string) => scene.items.find((i: any) => i.id === id);

for (const narrow of [false, true])
  for (const seat of seats)
    test(`the board fits ${narrow ? 'a phone, with squares a finger can hit' : 'a wide table'}, clear of the rest, for ${seat}`, () => {
      const scene = show(table([], seat), null, null, narrow);
      const squares = scene.items.filter((i: any) => i.kind === 'square');
      assert.equal(squares.length, 64);
      if (narrow) assert.ok(squares.every((i: any) => (i.w * 390) / scene.width >= 44), 'at least 44 px at 390');
      for (const o of scene.items.filter((i: any) => ['seat', 'tag', 'sheet'].includes(i.kind))) {
        assert.ok(o.x >= 0 && o.y >= 0 && o.x + o.w <= scene.width && o.y + o.h <= scene.height, `${o.id} is on the table`);
        for (const i of squares) assert.ok(i.y + i.h <= o.y || i.y >= o.y + o.h || i.x + i.w <= o.x || i.x >= o.x + o.w, `${o.id} is clear of ${i.id}`);
      }
      const [near, far] = seat === 's0' ? ['a1', 'a8'] : ['a8', 'a1'];
      assert.ok(item(scene, `square:${near}`).y > item(scene, `square:${far}`).y, 'your own men are nearest');
    });

test('a man is picked up, says where it may go, and is put down again', () => {
  const frame = table();
  const scene = show(frame);
  assert.equal(scene.status, 'Your turn: move a white piece.');
  const held = show(frame, item(scene, 'square:g1').select);
  assert.equal(item(held, 'square:f3').label, 'f3, empty, move here');
  assert.deepEqual(held.items.filter((i: any) => i.mark === 'go').map((i: any) => i.id).sort(), ['mark:go:square', 'mark:go:square'].map((_, k) => `mark:go:${['f3', 'h3'][k]}`));
  assert.deepEqual(item(held, 'square:f3').move, go('g1f3'));
  assert.equal(item(held, 'square:e5').moveIndex, undefined, 'anywhere else is refused');
  assert.equal(item(show(frame, item(held, 'square:g1').select), 'square:f3').label, 'f3, empty');
  assert.equal(show(frame, item(scene, 'square:g1').select, go('g1f3')).confirmLabel, 'Play Nf3');
});

test('a man keeps its id across the board and into the tray, where the usual count says who is ahead', () => {
  const scene = show(table(['e2e4', 'd7d5', 'e4d5']));
  const [pawn, home] = [item(scene, 'man:e2'), item(scene, 'square:d5')];
  assert.equal(pawn.x + pawn.w / 2, home.x + home.w / 2);
  assert.ok(item(scene, 'man:d7').w < pawn.w, 'taken men stand in the tray');
  assert.match(item(scene, 'seat:0').label, /white, ahead by 1, has taken 1 pawn$/);
  assert.equal(new Set(scene.items.map((i: any) => i.id)).size, scene.items.length);
  assert.deepEqual(scene.labels.filter((l: any) => l.id.startsWith('san:')).map((l: any) => l.text), ['e4', 'd5', 'exd5']);
});

test('taking in passing says so on the empty square', () => {
  const frame = table(['e2e4', 'a7a6', 'e4e5', 'd7d5']);
  assert.equal(item(show(frame, item(show(frame), 'square:e5').select), 'square:d6').label, 'd6, empty, take it');
});

test('a pawn on the far row is asked what it becomes, the queen first', () => {
  const frame = table(['h2h4', 'g7g5', 'h4g5', 'a7a6', 'g5g6', 'a6a5', 'g6h7', 'a5a4']);
  const held = show(frame, item(show(frame), 'square:h7').select);
  const there = show(frame, item(held, 'square:g8').select);
  assert.deepEqual(there.items.filter((i: any) => i.kind === 'choice').map((i: any) => i.label), ['queen', 'rook', 'bishop', 'knight'].map((k) => `Becomes a ${k}`));
  assert.equal(there.status, 'Choose what your pawn becomes.');
  const pending = item(there, 'choice:queen').move;
  assert.equal(show(frame, item(held, 'square:g8').select, pending).confirmLabel, 'Play hxg8=Q');
});

test('check, mate and a fallen king show', () => {
  const check = show(table(['e2e4', 'f7f6', 'd1h5'], 's1'));
  assert.equal(check.status, 'You are in check. Your turn: move a black piece.');
  assert.equal(item(check, 'square:e8').label, 'e8, black king, in check');
  assert.ok(item(check, 'mark:check:e8'));
  const mate = show(table(['f2f3', 'e7e5', 'g2g4', 'd8h4']));
  assert.match(mate.status, /^Game over: .*Alex won by checkmate\.$/);
  assert.equal(item(mate, 'man:e1').tilt, 90);
  assert.equal(item(mate, 'tag:resign'), undefined);
});

test('a draw is offered before a move, and answered on the other side', () => {
  assert.equal(item(show(table()), 'tag:offer').moveIndex !== undefined, true);
  assert.equal(show(table([{ kind: 'offer' }])).status, 'Your offer stands. Now move a white piece.');
  const theirs = show(table([{ kind: 'offer' }, 'e2e4'], 's1'));
  assert.equal(theirs.status, 'They offer a draw. Your turn: move a black piece.');
  assert.equal(item(theirs, 'tag:accept').label, 'Accept draw');
  assert.match(show(table([{ kind: 'offer' }, 'e2e4'])).status, /^You offered a draw\. Waiting for /);
});

test('a spectator can do nothing, and sees White nearest', () => {
  const scene = show(table([], null));
  assert.deepEqual(scene.items.filter((i: any) => i.move !== undefined || i.select !== undefined || i.kind === 'tag'), []);
  assert.ok(item(scene, 'square:a1').y > item(scene, 'square:a8').y);
});

test('no empty square is ever shared by touching it, on either turn', async () => {
  const { told, looked, shared } = await touched({ game: rules, players: 2, seed: 'touch-1', model, touch, secret: (i: any) => i.kind === 'square' && i.label.includes('empty'), moves: 40 } as any);
  assert.deepEqual(told.slice(0, 5), []);
  assert.ok(looked > 1000, `only ${looked} things pressed`);
  assert.deepEqual([...shared].sort(), ['man', 'seat']);
});
