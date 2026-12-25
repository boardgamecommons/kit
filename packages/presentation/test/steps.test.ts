// Picking a man up and saying where it goes, over lists of whole moves, and where men and boards lie.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { join } from 'node:path';
import { loadUi } from '../../games/hex/test/load-model.ts';

const src = (f: string) => loadUi(join(import.meta.dirname, `../src/${f}.ts`));
const [{ steps }, { squareBoard, closer, inTray }] = await Promise.all([src('steps'), src('square-board')]);

type M = { path: string[]; to?: string };
const legal: M[] = [
  { path: ['a1', 'a2'] }, { path: ['a1', 'a3'] },
  { path: ['c3', 'e5', 'c7'] }, { path: ['c3', 'e5', 'g3'] }, { path: ['c3', 'b4'] },
  { path: ['h2', 'f4', 'd6', 'b8'] },
  { path: ['g7', 'g8'], to: 'queen' }, { path: ['g7', 'g8'], to: 'knight' },
  { path: ['tray', 'd4'] }, { path: ['tray', 'd5'] },
];
const at = (local: string | null, pending: M | null = null, seq = 4) => steps({ frame: { seq, legalMoves: legal }, pending }, local, (m: M) => ({ path: m.path, choice: m.to }));
/** Taps places one after another, as the table does: a `select` becomes `local` and calls off what waits, a `move` waits. */
function taps(...places: string[]) {
  let [local, pending]: [string | null, M | null] = [null, null];
  for (const p of places) {
    const s = at(local, pending);
    const tap = s.choices.find((c: any) => c.choice === p)?.tap ?? s.tap(p);
    if (tap.select !== undefined) local = tap.select;
    pending = tap.move ?? (tap.select !== undefined ? null : pending);
  }
  return { s: at(local, pending), pending, local };
}

test('a man is picked up, put down, swapped for another and moved', () => {
  const none = at(null);
  assert.ok(none.lifts('a1') && none.lifts('tray') && !none.lifts('a2'));
  assert.deepEqual([none.onto, none.tap('a2'), none.from], [[], {}, undefined]);
  assert.deepEqual(taps('a1').s.onto, ['a2', 'a3']);
  assert.equal(taps('a1').s.tap('a1').selected, true);
  assert.equal(taps('a1', 'a1').s.from, undefined);
  assert.equal(taps('a1', 'g7').s.from, 'g7');
  const moved = taps('a1', 'a2');
  assert.deepEqual([moved.pending, moved.s.at, moved.s.whole], [legal[0], 'a2', true]);
  assert.equal(moved.s.tap('a2').selected, true);
  assert.deepEqual(taps('a1', 'a2', 'a3').pending, legal[1], 'it may still go elsewhere');
  assert.deepEqual([taps('a1', 'a2', 'a1').pending, taps('a1', 'a2', 'a1').s.at], [null, 'a1']);
  assert.deepEqual(taps('tray', 'd4').pending, legal[8]);
});

test('a chain is made stop by stop, or by its last square, and goes on by itself where there is one way', () => {
  assert.deepEqual(taps('c3').s.onto.sort(), ['b4', 'c7', 'e5', 'g3']);
  const half = taps('c3', 'e5');
  assert.deepEqual([half.pending, half.s.at, half.s.onto], [null, 'e5', ['c7', 'g3']]);
  assert.deepEqual(taps('c3', 'e5', 'g3').pending, legal[3]);
  assert.deepEqual(taps('c3', 'c7').pending, legal[2]);
  assert.deepEqual(taps('h2', 'f4').pending, legal[5]);
  assert.deepEqual(taps('h2', 'f4').s.path, ['h2', 'f4', 'd6', 'b8']);
});

test('what it becomes is chosen last', () => {
  const there = taps('g7', 'g8');
  assert.deepEqual([there.pending, there.s.at, there.s.choices.map((c: any) => c.choice)], [null, 'g8', ['queen', 'knight']]);
  const chosen = taps('g7', 'g8', 'knight');
  assert.deepEqual(chosen.pending, legal[7]);
  assert.deepEqual(chosen.s.choices.map((c: any) => c.tap.selected), [false, true]);
  assert.deepEqual(taps('g7', 'g8', 'knight', 'queen').pending, legal[6]);
});

test('a move that ends a chain is a drop that plays, and what is in hand does not outlive the turn', () => {
  assert.equal(taps('c3').s.tap('c7').select, undefined);
  const { local } = taps('c3', 'e5');
  assert.equal(at(local, null, 5).from, undefined);
  // The shell can bring back a waiting move the table never saw chosen.
  const back = at(null, legal[2]);
  assert.deepEqual([back.from, back.at, back.whole], ['c3', 'c7', true]);
});

test('no tap ever leads to a move that is not legal, or to nowhere', () => {
  const seen = new Set<string>();
  const walk = (local: string | null, pending: M | null) => {
    const k = JSON.stringify([local, pending]);
    if (seen.has(k)) return;
    seen.add(k);
    const s = at(local, pending);
    for (const tap of [...['a1', 'a2', 'a3', 'c3', 'e5', 'c7', 'g3', 'b4', 'h2', 'f4', 'd6', 'b8', 'g7', 'g8', 'tray', 'd4', 'd5', 'z9'].map((p) => s.tap(p)), ...s.choices.map((c: any) => c.tap)]) {
      if (tap.move) assert.equal(legal[tap.moveIndex], tap.move);
      if (tap.move || tap.select !== undefined) walk(tap.select ?? local, tap.move ?? null);
    }
  };
  walk(null, null);
  for (const m of legal) assert.ok([...seen].some((k) => k.includes(JSON.stringify(m))), `${JSON.stringify(m)} can be reached`);
});

test('a board turns to face the player, and a taller one still fits', () => {
  for (const narrow of [false, true]) {
    const o = { n: 8, narrow, on: 'squares' as const };
    const [plain, turned] = [squareBoard(o), squareBoard({ ...o, turned: true })];
    assert.deepEqual(plain.centre(0, 7), turned.centre(7, 0));
    assert.deepEqual(plain.centre(2, 3).map(Math.round), turned.centre(5, 4).map(Math.round));
    const close = closer({ n: 19, narrow, on: 'crossings', reach: { w: 390, h: 700 }, x: 18, y: 0, turned: true });
    const near = squareBoard({ n: 19, narrow, on: 'crossings', turned: true, close });
    assert.ok(near.shows(18, 0) && !near.shows(0, 18));
    const tall = squareBoard({ n: 9, rows: 10, narrow, on: 'crossings' });
    for (const [x, y] of [[0, 0], [8, 9]]) {
      const c = tall.box(x, y);
      assert.ok(c.x >= tall.x - 1 && c.y >= tall.y - 1 && c.x + c.w <= tall.x + tall.size + 1 && c.y + c.h <= tall.y + tall.tall + 1);
      assert.ok(tall.shows(x, y));
    }
    for (const b of [plain, tall]) {
      const { you, rival } = b.trays;
      for (const t of [you, rival]) {
        assert.ok(t.x >= 0 && t.y >= 0 && t.x + t.w <= b.width && t.y + t.h <= b.height);
        assert.ok(t.y + t.h <= b.y || t.y >= b.y + b.tall || t.x + t.w <= b.x || t.x >= b.x + b.size, 'clear of the board');
        for (const { feet: _, ...p } of Object.values(b.plates) as any[]) assert.ok(t.y + t.h <= p.y || t.y >= p.y + p.h || t.x + t.w <= p.x || t.x >= p.x + p.w, 'clear of the plates');
      }
      for (const count of [1, 5, 16]) for (const s of inTray(you, count, 40)) assert.ok(s.x >= you.x && s.x + s.w <= you.x + you.w + 0.01 && s.y + s.h <= you.y + you.h + 0.01, 'inside the tray');
    }
  }
});

test('room above the board is only for a phone, and moves everything below it down together', () => {
  const o = { n: 9, on: 'squares' as const };
  const [wide, plain, roomy] = [squareBoard({ ...o, narrow: false, above: 58 }), squareBoard({ ...o, narrow: true }), squareBoard({ ...o, narrow: true, above: 58 })];
  assert.deepEqual([wide.y, wide.height], [squareBoard({ ...o, narrow: false }).y, 700]);
  assert.deepEqual([roomy.y - plain.y, roomy.height - plain.height, roomy.plates.you.y - plain.plates.you.y, roomy.plates.rival.y - plain.plates.rival.y], [58, 58, 58, 0]);
});
