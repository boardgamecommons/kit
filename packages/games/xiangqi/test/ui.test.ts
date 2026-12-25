// The Chinese Chess table: where everything lies, what a point says, how a move is made in taps, which way up the board is, and what is shared.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { join } from 'node:path';
import { createRng, type Frame } from '@boardgamecommons/core';
import { touched } from '../../../presentation/test/touched.ts';
import { loadUi } from '../../hex/test/load-model.ts';
import type { State } from '../src/index.ts';
import { at, game, read, seats, SHORT } from './at.ts';

const [{ model }, { touch }] = await Promise.all(['model', 'touch'].map((f) => loadUi(join(import.meta.dirname, `../ui/${f}.ts`))));
const rng = createRng('ui');

function table(moves = '', seat: string | null = 's0', from: State = game.setup({ seats, rng })): Frame {
  let s: any = from;
  const log = moves.split(' ').filter(Boolean).map((m, i) => {
    const mover = s.toMove;
    const res = game.applyMove(s, mover, read(m), rng) as any;
    assert.ok(res.ok, `${m}: ${res.error}`);
    s = res.state;
    return { seq: i + 1, seat: mover, events: res.events };
  });
  const legalMoves = seat === null ? [] : game.getLegalMoves(s, seat);
  return { view: game.projectView(s, seat), seats, seat, activeSeats: game.activeSeats(s), legalMoves, log, bots: [], seatNames: { s1: 'Alex' }, outcome: game.outcome(s), seq: log.length } as unknown as Frame;
}
const show = (frame: Frame, local: string | null = null, pending: unknown = null, narrow = false, room?: object) => model({ t: 'frame', frame, pending }, narrow, local, room);
const item = (scene: any, id: string) => scene.items.find((i: any) => i.id === id);
const apart = (a: any, b: any) => a.y + a.h <= b.y || a.y >= b.y + b.h || a.x + a.w <= b.x || a.x >= b.x + b.w;
const goes = (scene: any) => scene.items.filter((i: any) => i.mark === 'go' || i.mark === 'take').map((i: any) => i.id.slice(5)).sort();

for (const narrow of [false, true])
  for (const seat of seats)
    test(`the board fits ${narrow ? 'a phone' : 'a wide table'}, clear of the rest, for ${seat}`, () => {
      const scene = show(table('', seat), null, null, narrow);
      const points = scene.items.filter((i: any) => i.kind === 'point');
      assert.equal(points.length, 90);
      const others = scene.items.filter((i: any) => ['seat', 'tag', 'sheet'].includes(i.kind));
      for (const [n, o] of others.entries()) {
        assert.ok(o.x >= 0 && o.y >= 0 && o.x + o.w <= scene.width && o.y + o.h <= scene.height, `${o.id} is on the table`);
        for (const i of [...points, ...others.slice(0, n)]) assert.ok(apart(i, o), `${o.id} is clear of ${i.id}`);
      }
      const [near, far] = seat === 's0' ? ['i1', 'i10'] : ['i10', 'i1'];
      assert.ok(item(scene, `point:${near}`).y > item(scene, `point:${far}`).y, 'your own pieces are nearest');
    });

test('each player counts files from their own right, and rows from their own side', () => {
  assert.equal(item(show(table()), 'point:h3').label, 'File 2, row 3, red cannon');
  assert.equal(item(show(table('b1c3', 's1')), 'point:b8').label, 'File 2, row 3, black cannon');
  assert.equal(item(show(table('', null)), 'point:e6').label, 'File 5, row 6, empty');
});

test('a piece is picked up, says where it may go, and is put down again', () => {
  const frame = table();
  const scene = show(frame);
  assert.equal(scene.status, 'Your turn: move a red piece.');
  const held = show(frame, item(scene, 'point:h3').select);
  assert.equal(held.status, 'Choose where it goes.');
  assert.deepEqual(goes(held), ['go:e3', 'go:f3', 'go:g3', 'go:h2', 'go:h4', 'go:h5', 'go:h6', 'go:h7', 'go:i3', 'go:d3', 'go:c3', 'take:h10'].sort());
  assert.equal(item(held, 'point:e3').label, 'File 5, row 3, empty, move here');
  assert.equal(item(held, 'point:h10').label, 'File 2, row 10, black horse, take it');
  assert.deepEqual(item(held, 'point:e3').move, read('h3e3'));
  assert.equal(item(held, 'point:e5').moveIndex, undefined, 'anywhere else is refused');
  assert.equal(item(show(frame, item(held, 'point:h3').select), 'point:e3').label, 'File 5, row 3, empty');
  assert.equal(show(frame, item(scene, 'point:h3').select, read('h3e3')).confirmLabel, 'Play C2=5');
});

test('a piece that is taken lies beside whoever took it, and keeps its id', () => {
  const scene = show(table('h3h10 i10h10'));
  assert.equal(new Set(scene.items.map((i: any) => i.id)).size, scene.items.length);
  const [cannon, horse] = [item(scene, 'man:h3'), item(scene, 'man:h10')];
  assert.deepEqual([cannon.side, cannon.as, horse.side, horse.as], ['red', 'cannon', 'black', 'horse']);
  for (const p of scene.items.filter((i: any) => i.kind === 'point')) assert.ok(apart(cannon, p) && apart(horse, p));
  assert.ok(horse.y > cannon.y, 'yours are nearest you');
  assert.match(item(scene, 'seat:0').label, /: red, has taken 1 horse$/);
  assert.match(item(scene, 'seat:1').label, /Alex: black, has taken 1 cannon$/);
});

test('check, mate and a fallen general show', () => {
  const check = show(table('a1a10', 's1', at('4g4/9/9/9/9/9/9/9/9/R2G5 w')));
  assert.equal(check.status, 'You are in check. Your turn: move a black piece.');
  assert.equal(item(check, 'point:e10').label, 'File 5, row 1, black general, in check');
  assert.ok(item(check, 'mark:check:e10'));
  const mate = show(table(SHORT));
  assert.match(mate.status, /^Game over: .*You.* won by checkmate\.$/);
  assert.deepEqual([item(mate, 'man:e10').tilt, item(mate, 'man:e1').tilt], [90, 0]);
  assert.equal(item(mate, 'tag:resign'), undefined);
});

test('a move that ends the game by repeating says how before it is made', () => {
  const frame = table('a1a10 e10e9 a10a9 e9e10 a9a10 e10e9 a10a9 e9e10', 's0', at('4g4/9/9/9/9/9/9/9/9/R2G5 w'));
  const from = item(show(frame), 'point:a9').select;
  assert.equal(item(show(frame, from), 'point:a10').label, 'File 9, row 10, empty, move here and lose');
  const ready = show(frame, from, read('a9a10'));
  assert.equal(ready.confirmLabel, 'Play R9+1 and lose');
  assert.equal(ready.status, 'This position has come up twice already. A third time ends the game: you lose, because you kept giving check.');
  assert.equal(item(show(frame, from), 'point:a8').label, 'File 9, row 8, empty, move here');
});

test('a draw is offered, answered and announced', () => {
  const tag = (scene: any) => scene.items.filter((i: any) => i.kind === 'tag').map((i: any) => i.label).sort();
  assert.deepEqual(tag(show(table())), ['Offer draw', 'Resign']);
  assert.equal(show(table(), null, { kind: 'offer' }).confirmLabel, 'Offer a draw');
  assert.equal(show(table('offer')).status, 'Your offer stands. Now move a red piece.');
  const asked = show(table('offer b1c3', 's1'));
  assert.deepEqual([asked.status, tag(asked)], ['They offer a draw. Your turn: move a black piece.', ['Accept draw', 'Resign']]);
  assert.equal(show(table('offer b1c3')).status, 'You offered a draw. Waiting for Alex…');
});

test('simple signs reach every piece, and a phone held sideways leaves out the small print', () => {
  const simple = show(table('', 's0', game.setup({ seats, rng, options: { signs: 'simple' } }) as State));
  assert.ok(simple.items.filter((i: any) => i.kind === 'man').every((i: any) => i.simple));
  assert.equal(show(table()).labels.filter((l: any) => l.id.startsWith('near:')).map((l: any) => l.text).join(''), '987654321');
  const sideways = show(table(SHORT), null, null, false, { reach: { w: 844, h: 320 }, text: 1 });
  assert.equal(sideways.labels.some((l: any) => /^(near|far|move):/.test(l.id)), false);
});

test('a spectator can do nothing, and sees Red nearest', () => {
  const scene = show(table('', null));
  assert.deepEqual(scene.items.filter((i: any) => i.move !== undefined || i.select !== undefined || i.kind === 'tag'), []);
  assert.ok(item(scene, 'point:e1').y > item(scene, 'point:e10').y);
});

test('no empty point is ever shared by touching it, on either turn', async () => {
  const { told, looked, shared } = await touched({ game, players: 2, seed: 'touch-1', model, touch, secret: (i: any) => i.kind === 'point' && i.label.includes('empty'), moves: 40 } as any);
  assert.deepEqual(told.slice(0, 5), []);
  assert.ok(looked > 1000, `only ${looked} things pressed`);
  assert.deepEqual([...shared].sort(), ['man', 'seat']);
});
