// The Crokinole table: where everything lies, what aiming gives, how a flick is shown, and what is shared.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { join } from 'node:path';
import { createRng, type Frame, type GameStory } from '@boardgamecommons/core';
import { finished } from '../../../core/test/finished.ts';
import { touched } from '../../../presentation/test/touched.ts';
import { loadUi } from '../../hex/test/load-model.ts';
import { describeEvent } from '../ui/events.ts';
import game, { facing, headingOf, resolve, speedOf, type Disc, type State } from '../src/index.ts';
import { slide, TICKS } from '../src/physics.ts';

const ui = (f: string) => loadUi(join(import.meta.dirname, `../ui/${f}`));
const [{ model, steps, slideOf, aimOf, angleTo }, { touch }, { story }, { COLOURS }, { ahead, aheadInWords }] = await Promise.all(['model.ts', 'touch.ts', 'story.ts', 'art.ts', 'guide.ts'].map(ui));

const flick = (from: number, angle: number, power: number) => ({ kind: 'flick', from, angle, power });
/** The table as `me` sees it after these moves. */
function table(players: number, moves: object[] = [], me: string | null = 's0'): Frame {
  const seats = Array.from({ length: players }, (_, i) => `s${i}`);
  let s: any = game.setup({ seats, rng: createRng('ui') });
  for (const [i, m] of moves.entries()) {
    const res = game.applyMove(s, game.activeSeats(s)[0], m as any, createRng(`ui:${i}`)) as any;
    assert.ok(res.ok, res.error);
    s = res.state;
  }
  return { view: s, seats, seat: me, activeSeats: game.activeSeats(s), legalMoves: me ? game.getLegalMoves(s, me) : [], log: [], bots: [], seatNames: {}, outcome: game.outcome(s), seq: moves.length } as unknown as Frame;
}
const msg = (frame: Frame) => ({ t: 'frame', frame, pending: null });
const view = (f: Frame) => f.view as unknown as State;

for (const players of [2, 3, 4])
  for (const narrow of [false, true])
    test(`${players} players and all their discs fit ${narrow ? 'a phone' : 'a wide table'}, clear of each other`, () => {
      const moves = Array.from({ length: 11 }, (_, i) => flick(((i * 1100) % 8000) - 4000, 0, 11 + (i % 5) * 3));
      for (const me of [...Array(players).keys()].map((i) => `s${i}`)) {
        const scene = model(msg(table(players, moves, me)), narrow);
        for (const i of scene.items) assert.ok(i.x >= 0 && i.y >= 0 && i.x + i.w <= scene.width && i.y + i.h <= scene.height, `${me}: ${i.id} is on the table`);
        assert.equal(scene.items.filter((i: any) => i.kind === 'disc').length, 24, 'every disc of the round is somewhere');
        const plates = scene.items.filter((i: any) => i.kind === 'seat');
        assert.equal(plates.length, players);
        for (const p of plates)
          for (const i of scene.items) {
            if (i === p || (i.kind === 'disc' && i.lies === 'pile')) continue;
            assert.ok(i.y + i.h <= p.y || i.y >= p.y + p.h || i.x + i.w <= p.x || i.x >= p.x + p.w, `${me}: ${p.id} is clear of ${i.id}`);
          }
      }
    });

test('everybody sees their own line nearest them', () => {
  for (const players of [2, 3, 4])
    for (const me of ['s0', 's1']) {
      const scene = model(msg(table(players, me === 's0' ? [] : [flick(0, 0, 11)], me)), false);
      const mine = scene.items.find((i: any) => i.mark === 'ready');
      assert.ok(Math.abs(mine.x + mine.w / 2 - scene.board.x) < 1 && mine.y > scene.board.y, `${me} of ${players}`);
    }
});

test('pressing a rival disc or the hole aims at it, and then the disc is ready to flick', () => {
  const f = table(2, [flick(-1500, 300, 12)], 's1');
  const [d] = view(f).discs;
  const items = model(msg(f), false).items;
  assert.equal(items.find((i: any) => i.mark === 'ready').move, undefined, 'nothing can be flicked before it is aimed');
  const local = items.find((i: any) => i.id === d.id).select;
  const aim = aimOf(f, local);
  assert.equal(aim.angle, angleTo(0, 18000, d));
  assert.equal(ahead(aim, [d], 18000).meets.disc.id, d.id);
  const ready = model(msg(f), false, local).items.find((i: any) => i.mark === 'ready');
  assert.deepEqual(ready.move, { kind: 'flick', from: aim.from, angle: aim.angle, power: aim.power });
  assert.equal(aimOf(f, items.find((i: any) => i.id === 'hole').select).angle, 0);
  assert.equal(aimOf({ ...f, seq: f.seq + 1 }, local).power, 0, 'an aim is gone with its turn');
});

test('no aim the table makes is one of the flicks the rules list, so none asks to be confirmed', () => {
  for (const { from, angle } of game.getLegalMoves(view(table(2)) as any, 's0') as unknown as { from: number; angle: number }[]) assert.ok(from % 10 || angle % 10, `${from} ${angle}`);
});

test('the guide tells the truth: with no wobble the disc meets first what it says, or stops where it says', () => {
  const rng = createRng('guide');
  const s = view(table(2));
  const told = { disc: 0, peg: 0, edge: 0, stops: 0, hole: 0 };
  let grazed = 0;
  for (let k = 0; k < 900; k++) {
    const discs: Disc[] = [];
    for (let i = 0; i < 6; i++) {
      const p = { x: rng.int(16_000) - 8000, y: rng.int(16_000) - 8000 };
      if (discs.every((d) => (d.x - p.x) ** 2 + (d.y - p.y) ** 2 > 1300 ** 2) && p.x ** 2 + p.y ** 2 > 1000 ** 2) discs.push({ ...p, id: `d${i}`, side: 1 });
    }
    // Every third is a soft one at the hole.
    const from = (rng.int(81) - 40) * 100;
    const aim = k % 3 ? { from, angle: (rng.int(161) - 80) * 10, power: 1 + rng.int(100) } : { from, angle: (rng.int(21) - 10) * 10, power: 8 + rng.int(12) };
    const face = facing(s, 's0');
    const said = ahead(aim, discs, face);
    const { slid } = resolve(discs, { seat: 's0', side: 0, id: 'me', from: aim.from, angle: aim.angle, speed: speedOf(aim.power) }, face);
    const first = slid.hits[0];
    const did = first ? (first.kind === 'ditch' ? 'edge' : first.kind) : 'stops';
    // The fixed-point solver and floating-point guide can disagree at a tangent.
    if (did === 'hole') {
      if (said.meets) grazed += said.hole ? 0 : 1;
      else assert.ok(said.hole, `flick ${k} fell in a hole nobody was told of`);
    } else if (did !== (said.meets?.kind ?? 'stops') || (did === 'disc' && discs[Math.min(first.a, first.b)].id !== said.meets.disc.id)) grazed++;
    else if (did === 'stops') assert.ok(Math.hypot(slid.spots.at(-1)!.x - said.end.x, slid.spots.at(-1)!.y - said.end.y) < 60, `flick ${k} stopped elsewhere`);
    told[did as 'disc']++;
  }
  for (const [what, n] of Object.entries(told)) assert.ok(n > 20, `${what}: only ${n}`);
  assert.ok(grazed <= 27, `${grazed} of 900 went another way than the guide said`);
  assert.equal(aheadInWords({ end: { x: 0, y: 12_000 }, meets: null, hole: false }, () => ''), 'stops on the outer line');
});

test('a slide is shown just as the rules played it, and ends where the discs lie', () => {
  const [before, after] = [table(2, [flick(0, 20, 12)], 's1'), table(2, [flick(0, 20, 12), flick(0, -20, 45)], 's1')];
  const s = view(after);
  const { result, ways, ms } = slideOf(s);
  const at = slide(result.all, result.all.length - 1, headingOf(s.last!.shot.from, s.last!.shot.angle, 18000), s.last!.shot.speed);
  assert.deepEqual(result.slid.spots, at.spots);
  for (const [id, way] of ways) {
    const end = at.spots[result.all.findIndex((d: Disc) => d.id === id)];
    assert.ok(Math.hypot(way.at(-1)[1] - end.x, way.at(-1)[2] - end.y) < 2, id);
    assert.ok(way.every((p: number[], i: number) => i === 0 || p[0] >= way[i - 1][0]), 'in order of time');
  }
  // The one who flicked sees it go at once. Others see the disc put down first.
  const names = (f: Frame, was: Frame) => steps(msg(f), msg(was)).map((x: { name: string }) => x.name);
  assert.deepEqual(names(after, before), ['slide', 'still']);
  assert.deepEqual(names({ ...after, seat: 's0' }, { ...before, seat: 's0' }), ['place', 'slide', 'still']);
  assert.equal(steps(msg(after), msg(before))[0].ms, ms);
  // Until it has been shown, the table says nothing of how it went.
  const during = model(msg(after), false, null, { msg: msg(after), step: 'slide' });
  assert.equal(during.shownTo, after.seq - 1);
  assert.equal(during.status, 'Your disc slides…');
  assert.ok(during.items.filter((i: any) => i.track).length >= 2);
  assert.equal(model(msg(after), false).shownTo, after.seq);
});

test('a finished round lies there to be counted before the board is cleared', () => {
  const moves: object[] = [];
  while (moves.length < 24) moves.push((game.getLegalMoves(view(table(2, moves)) as any, `s${moves.length % 2}`)[0] as object));
  const [was, clear] = [table(2, moves.slice(0, 23)), table(2, moves)];
  assert.deepEqual(steps(msg(clear), msg(was)).map((x: { name: string }) => x.name).slice(-1), ['count']);
  const counted = model(msg(clear), false, null, { msg: msg(clear), step: 'count' });
  assert.match(counted.status, /^Round 1: .+\d+ to \d+\.$/);
  assert.equal(counted.badge, 'Round 1 of 4');
  const next = model(msg(clear), false);
  assert.equal(next.badge, 'Round 2 of 4');
  assert.equal(next.items.filter((i: any) => i.kind === 'disc' && i.lies === 'board').length, 0);
});

const luminance = (hex: string) => {
  const [r, g, b] = [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16) / 255).map((c) => (c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4));
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
};
test('discs stand out from the board, or carry an edge that does, and their marks from their face, in every theme', () => {
  const contrast = (a: string, b: string) => (Math.max(luminance(a), luminance(b)) + 0.05) / (Math.min(luminance(a), luminance(b)) + 0.05);
  for (const [name, c] of Object.entries(COLOURS) as [string, any][]) {
    for (const k of [0, 1, 2]) {
      assert.ok(Math.max(contrast(c.disc[k], c.board), contrast(c.edge[k], c.board)) >= 3, `${name}: disc ${k} on the board`);
      assert.ok(contrast(c.disc[k], c.ring[k]) >= 3, `${name}: the mark on disc ${k} is ${contrast(c.disc[k], c.ring[k]).toFixed(2)}`);
    }
    assert.ok(contrast(c.disc[0], c.disc[1]) >= 7, `${name}: Dark and Light`);
    assert.ok(contrast(c.line, c.board) >= 3, `${name}: the lines`);
  }
});

test('Nobody is shown where the player whose turn it is may be taking aim', async () => {
  const { told, looked, shared, unread } = await touched({ game, players: 2, seed: 'touch-1', model, touch, secret: () => false, moves: 30 });
  assert.deepEqual(told.slice(0, 5), []);
  assert.deepEqual([...unread], [], 'a room passes on every name');
  assert.ok(looked > 60, `only ${looked} things pressed`);
  assert.deepEqual([...shared].sort(), ['disc', 'hole', 'seat']);
});

test('the story gives the score and the flicks that moved it most', async () => {
  const { frame } = await finished(game, 2, 'story-1');
  const told = (await story(frame)) as GameStory;
  const [hi, lo] = view(frame).match.toSorted((a, b) => b - a);
  assert.equal(told.how, hi === lo ? `${hi} points each in the match` : `By ${hi - lo}, ${hi} to ${lo} over 4 rounds`);
  assert.equal(told.turns.length, 3);
  for (const t of told.turns) assert.match(t.text, /^\{s\d\} (made|knocked) .+ in round [1-4]$/);
  assert.deepEqual(Object.keys(told.best).sort(), ['s0', 's1']);
});

test('the move log is in plain words', () => {
  const say = (e: object) => describeEvent(e as any, {});
  assert.equal(say({ type: 'flicked', twenties: 1, cleared: 2 }), 'made a twenty and knocked 2 off');
  assert.equal(say({ type: 'flicked', twenties: 0, cleared: 0, hit: true }), 'hit a rival disc');
  assert.equal(say({ type: 'flicked', fouled: true, twenties: 0, cleared: 0 }), 'missed, and the disc came off');
  assert.equal(say({ type: 'passed' }), 'had no room to flick');
  assert.equal(say({ type: 'round', round: 2, points: [35, 20] }), 'round 2 ended 35 to 20');
  assert.equal(say({ type: 'turn-timeout' }), null);
});

test('the preview joins once at its current position, sharing the remaining clock with struck discs', async () => {
  const { resume } = await ui('playback.ts');
  const track = { key: 'authoritative', at: [[0, 0, 0], [32, 32, 64], [64, 60, 90]] };
  const join = { elapsed: 20, x: 19, y: 39 };
  assert.deepEqual(resume(track, join, true).at, [[0, 19, 39], [12, 32, 64], [44, 60, 90]]);
  assert.deepEqual(resume(track, join, false).at, [[0, 20, 40], [12, 32, 64], [44, 60, 90]]);
});

test('a host shot produces a compact film without adding keyframes to state', async () => {
  const { encode, decode } = await import('#physics');
  const state = view(table(2, [flick(0, 20, 12), flick(0, -20, 45)]));
  const before = JSON.stringify(state);
  const { film } = slideOf(state);
  const bytes = encode(film);
  assert.ok(bytes.length < 6000 && film.sounds.some((h: { kind: string }) => h.kind === 'disc'));
  assert.deepEqual(decode(bytes).frames, film.frames);
  assert.equal(JSON.stringify(state), before);
  console.log('Two-disc replay', bytes.length, 'bytes');
});

test('the guide stops at a captured twenty and follows a faster shot across the cup', () => {
  const straight = (power: number) => ahead({ from: 0, angle: 0, power }, [], 0);
  assert.deepEqual(straight(18).end, { x: 0, y: 0 });
  assert.equal(aheadInWords(straight(18), () => ''), 'stops at the hole');
  assert.ok(straight(24).end.y < -10000);
  assert.equal(straight(24).meets, null);
});

test('a terminal cup impact sounds before playback clears the slide timers', () => {
  const after = table(2, [flick(0, 0, 18)]);
  const { film, ms } = slideOf(view(after));
  const last = film.sounds.at(-1);
  assert.equal(last.kind, 'hole20');
  assert.equal(last.tick, film.ticks);
  assert.ok(ms > last.tick * 1000 / TICKS);
});
