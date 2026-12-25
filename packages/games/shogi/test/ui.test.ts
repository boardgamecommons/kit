// The Shogi table: where everything lies, what a square says, how a move or a drop is made in taps, which way up the board is, and what is shared.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { join } from 'node:path';
import { createRng, type Frame } from '@boardgamecommons/core';
import { touched } from '../../../presentation/test/touched.ts';
import { loadUi } from '../../hex/test/load-model.ts';
import { KINDS } from '../src/board.ts';
import rules from '../src/index.ts';

const game = rules as any;
const [{ model }, { touch }] = await Promise.all(['model', 'touch'].map((f) => loadUi(join(import.meta.dirname, `../ui/${f}.ts`))));
const rng = createRng('ui');
const seats = ['s0', 's1'];
const go = (m: string) => (m[1] === '*' ? { kind: 'drop', man: KINDS[' PLNSGBR'.indexOf(m[0])], to: m.slice(2) } : { kind: 'move', from: m.slice(0, 2), to: m.slice(2, 4), ...(m[4] ? { promote: true } : {}) });

function table(moves = '', seat: string | null = 's0', change: object = {}): Frame {
  let s: any = { ...game.setup({ seats, rng }), ...change };
  const log = moves.split(' ').filter(Boolean).map((m, i) => {
    const mover = s.toMove;
    const res = game.applyMove(s, mover, go(m), rng);
    assert.ok(res.ok, `${m}: ${res.error}`);
    s = res.state;
    return { seq: i + 1, seat: mover, events: res.events };
  });
  const legalMoves = seat === null ? [] : game.getLegalMoves(s, seat);
  return { view: game.projectView(s, seat), seats, seat, activeSeats: game.activeSeats(s), legalMoves, log, bots: [], seatNames: { s1: 'Alex' }, outcome: game.outcome(s), seq: log.length } as unknown as Frame;
}
const show = (frame: Frame, local: string | null = null, pending: unknown = null, narrow = false) => model({ t: 'frame', frame, pending }, narrow, local);
const item = (scene: any, id: string) => scene.items.find((i: any) => i.id === id);
const apart = (a: any, b: any) => a.y + a.h <= b.y || a.y >= b.y + b.h || a.x + a.w <= b.x || a.x >= b.x + b.w;
/** Bishops traded, so both have one in hand. */
const TRADED = '7g7f 3c3d 8h2b+ 3a2b';

for (const narrow of [false, true])
  for (const seat of seats)
    test(`the board fits ${narrow ? 'a phone, with squares a finger can hit' : 'a wide table'}, clear of the rest, for ${seat}`, () => {
      const scene = show(table('', seat), null, null, narrow);
      const squares = scene.items.filter((i: any) => i.kind === 'square');
      assert.equal(squares.length, 81);
      const others = [...scene.items.filter((i: any) => ['seat', 'tag'].includes(i.kind)), { id: 'your stand', ...scene.stands.you }, { id: 'their stand', ...scene.stands.rival }];
      for (const [n, o] of others.entries()) {
        assert.ok(o.x >= 0 && o.y >= 0 && o.x + o.w <= scene.width && o.y + o.h <= scene.height, `${o.id} is on the table`);
        for (const i of [...squares, ...others.slice(0, n)]) assert.ok(apart(i, o), `${o.id} is clear of ${i.id}`);
      }
      const [near, far] = seat === 's0' ? ['9i', '9a'] : ['9a', '9i'];
      assert.ok(item(scene, `square:${near}`).y > item(scene, `square:${far}`).y, 'your own pieces are nearest');
    });

test('your own pieces point away from you and theirs at you, whichever side you play', () => {
  for (const [seat, mine] of [['s0', '7g'], ['s1', '7c'], [null, '7g']] as const) {
    const scene = show(table('', seat));
    const all = scene.items.filter((i: any) => i.kind === 'man');
    assert.equal(all.length, 40);
    assert.equal(all.filter((i: any) => i.theirs).length, 20);
    assert.equal(item(scene, `man:${mine}`).theirs, false);
  }
});

test('a piece is picked up, says where it may go, and is put down again', () => {
  const frame = table();
  const scene = show(frame);
  assert.equal(scene.status, 'Your turn: move a piece.');
  assert.equal(item(scene, 'square:7g').label, '7g, your pawn');
  assert.equal(item(scene, 'square:3c').label, '3c, their pawn');
  const held = show(frame, item(scene, 'square:2h').select);
  assert.equal(held.status, 'Choose where it goes.');
  assert.equal(item(held, 'square:5h').label, '5h, empty, move here');
  assert.deepEqual(held.items.filter((i: any) => i.mark === 'go').map((i: any) => i.id).sort(), ['1h', '3h', '4h', '5h', '6h', '7h'].map((s) => `mark:go:${s}`));
  assert.deepEqual(item(held, 'square:5h').move, go('2h5h'));
  assert.equal(item(held, 'square:5e').moveIndex, undefined, 'anywhere else is refused');
  assert.equal(item(show(frame, item(held, 'square:2h').select), 'square:5h').label, '5h, empty');
  assert.equal(show(frame, item(scene, 'square:7g').select, go('7g7f')).confirmLabel, 'Play P-7f');
});

test('a piece that is taken goes to the hand, keeps its id, and is dropped from there', () => {
  const frame = table(TRADED);
  const scene = show(frame);
  assert.equal(scene.status, 'Your turn: move a piece, or drop one from your hand.');
  assert.equal(item(scene, 'hand:bishop').label, '1 bishop in your hand');
  // Theirs started on 2b and ours on 8h, and they have changed hands.
  const [mine, theirs] = [item(scene, 'man:2b'), item(scene, 'man:8h')];
  assert.deepEqual([mine.as, mine.theirs, mine.promoted, theirs.theirs, theirs.promoted], ['bishop', false, false, true, false]);
  assert.match(item(scene, 'seat:1').label, /plays second, has 1 bishop in hand$/);
  assert.match(item(show(table()), 'seat:0').label, /plays first, nothing in hand$/);
  const held = show(frame, item(scene, 'hand:bishop').select);
  assert.equal(item(held, 'square:5e').label, '5e, empty, drop it here');
  assert.deepEqual(item(held, 'square:5e').move, go('B*5e'));
  assert.equal(show(frame, item(scene, 'hand:bishop').select, go('B*5e')).confirmLabel, 'Play B*5e');
  assert.equal(new Set(scene.items.map((i: any) => i.id)).size, scene.items.length);
});

test('several of a kind lie together with their number, and a spectator can’t pick them up', () => {
  const hands = [['P1c', 'P2c', 'P3c'], ['p1g', 'p2g']];
  const board = game.setup({ seats, rng }).board.map((m: string | null) => (m && ['p1c', 'p2c', 'p3c', 'P1g', 'P2g'].includes(m) ? null : m));
  const scene = show(table('', 's0', { hands, board }));
  assert.deepEqual(scene.labels.filter((l: any) => l.id.startsWith('count:')).map((l: any) => [l.id, l.text]).sort(), [['count:0:pawn', '3'], ['count:1:pawn', '2']]);
  assert.equal(item(scene, 'hand:pawn').label, '3 pawns in your hand');
  const held = show(table('', 's0', { hands, board }), item(scene, 'hand:pawn').select, go('P*2e'));
  assert.equal(held.labels.find((l: any) => l.id === 'count:0:pawn').text, '2', 'one is on the board');
  assert.equal(held.items.some((i: any) => i.mark === 'go' && i.id.endsWith('4e')), false, 'our own pawn stands on that file');
  assert.equal(item(show(table('', null, { hands, board })), 'hand:pawn'), undefined);
});

test('a move that may promote asks, showing both sides of the piece, and one that must doesn’t', () => {
  const frame = table('7g7f 3c3d');
  const held = show(frame, item(show(frame), 'square:8h').select);
  const there = show(frame, item(held, 'square:2b').select);
  assert.equal(there.status, 'Promote it, or leave it as it is.');
  const choices = there.items.filter((i: any) => i.kind === 'choice');
  assert.deepEqual(choices.map((i: any) => [i.id, i.label, i.promoted]), [['choice:promote', 'Promote to horse', true], ['choice:stay', 'Leave as bishop', false]]);
  for (const c of choices) assert.ok(apart(c, item(there, 'square:2b')) && c.x >= there.board.x);
  assert.equal(show(frame, item(held, 'square:2b').select, item(there, 'choice:promote').move).confirmLabel, 'Play Bx2b+');
  const mated = table('7g7f 3c3d 8h2b+ 6a7b 2b2a 5c5d B*3c 5a6a N*5c 6a5b');
  const knight = show(mated, item(show(mated), 'square:5c').select);
  assert.deepEqual(item(knight, 'square:4a').move, go('5c4a+'));
});

test('check, mate and a fallen king show', () => {
  const check = show(table('7g7f 3c3d 8h2b+ 6a7b 2b2a 5c5d B*3c', 's1'));
  assert.match(check.status, /^You are in check\. Your turn: move a piece/);
  assert.equal(item(check, 'square:5a').label, '5a, your king, in check');
  assert.ok(item(check, 'mark:check:5a'));
  const mate = show(table('7g7f 3c3d 8h2b+ 6a7b 2b2a 5c5d B*3c 5a6a N*5c 6a5b 5c4a+ 5b4a G*5a'));
  assert.match(mate.status, /^Game over: .*You.* won by checkmate\.$/);
  assert.equal(item(mate, 'man:5a').tilt, 24);
  assert.equal(item(mate, 'tag:resign'), undefined);
});

test('a position that is back for the third time is announced', () => {
  const round = '2h3h 8b7b 3h2h 7b8b';
  assert.match(show(table(`${round} ${round}`)).status, /^Third time for this position: a fourth ends the game\./);
  assert.equal(show(table(round)).status, 'Your turn: move a piece.');
});

test('winning by entering is offered once a king is far enough on, and a refusal says what is missing', () => {
  assert.equal(item(show(table()), 'tag:enter'), undefined);
  const board = game.setup({ seats, rng }).board.map((m: string | null) => (m === 'K5i' || m === 'p5c' ? null : m));
  board[22] = 'K5i';
  for (const narrow of [false, true]) {
    const scene = show(table('', 's0', { board }), null, null, narrow);
    const tag = item(scene, 'tag:enter');
    assert.deepEqual([tag.label, tag.move, tag.moveIndex], ['Enter', { kind: 'enter' }, undefined]);
    assert.ok(apart(tag, item(scene, 'tag:resign')));
  }
  assert.equal(show(table(), null, { kind: 'resign' }).confirmLabel, 'Resign');
});

test('a spectator can do nothing, and sees the first player nearest', () => {
  const scene = show(table('', null));
  assert.deepEqual(scene.items.filter((i: any) => i.move !== undefined || i.select !== undefined || i.kind === 'tag'), []);
  assert.ok(item(scene, 'square:9i').y > item(scene, 'square:9a').y);
  assert.match(item(scene, 'square:7g').label, /^7g, .+’s pawn$/);
});

test('no empty square is ever shared by touching it, on either turn', async () => {
  const { told, looked, shared } = await touched({ game: rules, players: 2, seed: 'touch-1', model, touch, secret: (i: any) => (i.kind === 'square' && i.label.includes('empty')) || i.kind === 'choice', moves: 40 } as any);
  assert.deepEqual(told.slice(0, 5), []);
  assert.ok(looked > 1000, `only ${looked} things pressed`);
  assert.deepEqual([...shared].sort(), ['man', 'seat']);
});
