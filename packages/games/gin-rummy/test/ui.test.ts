// The Gin rummy table: what each player is drawn, what can be pressed and dragged, what others may see touched, its words and its story.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { join } from 'node:path';
import { act, botMove, frameFor, hostOf, startMatch, type Frame, type Game, type GameEvent, type GameStory, type Json } from '@boardgamecommons/core';
import { finished } from '../../../core/test/finished.ts';
import { touched } from '../../../presentation/test/touched.ts';
import { loadUi } from '../../hex/test/load-model.ts';
import game, { type State, type View } from '../src/index.ts';
import { redealt } from './hidden.ts';

const [{ model }, { touch }, { describeEvent, sayEvent }, { story }, { held, keep, arranged }] = await Promise.all(['model', 'touch', 'events', 'story', 'order'].map((f) => loadUi(join(import.meta.dirname, `../ui/${f}.ts`))));
const names = { s0: 'You', s1: 'Maya' };
const host = hostOf(game as unknown as Game);
const viewOf = (f: Frame) => f.view as unknown as View;
const draw = (frame: Frame, narrow: boolean, local: string | null = null, pending: Json = null) => model({ t: 'frame', frame, pending }, narrow, local);

/** Every position of a match of bots, until `stop` says so. */
async function positions(seed: string, options = { target: 50, oklahoma: false }, most = 1000) {
  let rec = await startMatch(host, { version: 'test', seats: ['s0', 's1'], bots: ['s0', 's1'], seed, options });
  const all = [rec];
  for (let n = 0; n < most; n++) {
    const status = await host.status(rec.state);
    if (status.outcome) break;
    const seat = status.activeSeats[0];
    const res = await act(host, rec, seat, { kind: 'move', move: await botMove(host, rec, seat) });
    assert.ok(res.ok);
    all.push((rec = res.rec));
  }
  return all;
}

test('no card in a hand, choice or drawn card is ever shared by touching it', async () => {
  const secret = (i: { id: string }) => /^(hand|gap|meld):|^(drawn|hand|sort|reorder|knock|done|pass|discard)$/.test(i.id);
  const { told, looked, shared, unread } = await touched({ game, players: 2, seed: 'touch-1', model, touch, secret, moves: 60 });
  assert.deepEqual(told.slice(0, 5), []);
  assert.deepEqual([...unread], []);
  assert.ok(looked > 300, `only ${looked} things pressed`);
  assert.deepEqual([...shared].sort(), ['pile', 'seat', 'stock']);
});

test('the table looks the same whatever the cards are that a player cannot see', async () => {
  let compared = 0;
  const phases = new Set<string>();
  for (const seed of ['swap-1', 'swap-2'])
    for (const rec of await positions(seed)) {
      const st = rec.state as unknown as State;
      for (const viewer of ['s0', 's1', null]) {
        const other = { ...rec, state: redealt(st, viewer, `${seed}-${rec.seq}`) as unknown as Json };
        const [a, b] = [await frameFor(host, rec, viewer), await frameFor(host, other, viewer)];
        for (const narrow of [true, false]) assert.deepEqual(draw(b, narrow), draw(a, narrow), `${seed} seq ${rec.seq} ${viewer}`);
        phases.add(st.phase);
        compared++;
      }
    }
  assert.ok(compared > 150, `${compared}`);
  assert.deepEqual([...phases].sort(), ['discard', 'draw', 'layoff', 'offer', 'over', 'show']);
});

test('every legal move can be pressed or chosen, everything pressed is at least 44 px on a 390 px phone, and nothing hangs over the edge', async () => {
  const seen = new Set<string>();
  for (const seed of ['fit-1', 'fit-2', 'fit-3'])
    for (const rec of await positions(seed, { target: 50, oklahoma: seed === 'fit-3' }))
      for (const viewer of ['s0', 's1', null])
        for (const narrow of [true, false]) {
          const frame = await frameFor(host, rec, viewer);
          const v = viewOf(frame);
          const scene = draw(frame, narrow);
          const px = narrow ? 390 / scene.width : 1;
          const where = `${seed} seq ${rec.seq} ${viewer} ${v.phase}${narrow ? ' phone' : ''}`;
          for (const i of scene.items) {
            assert.ok(i.x >= -1 && i.x + i.w <= scene.width + 1 && i.y >= -9 && i.y + i.h <= scene.height + 1, `${where}: ${i.id} at ${i.x},${i.y} ${i.w}x${i.h}`);
            if (!i.unseen && (i.moveIndex !== undefined || i.select !== undefined)) assert.ok(i.w * px >= 44 && i.h * px >= 44, `${where}: ${i.id} is ${i.w * px} by ${i.h * px}`);
          }
          assert.equal(new Set(scene.items.map((i: any) => i.piece ?? i.id)).size, scene.items.length, `${where}: a piece is on the table once`);
          assert.equal(new Set(scene.labels.map((l: any) => l.id)).size, scene.labels.length, where);
          // Pressing each card in turn, the moves on offer come to every legal one.
          const offered = new Set<number>();
          for (const local of [null, ...scene.items.map((i: any) => i.select ?? i.lifts).filter(Boolean)]) for (const i of draw(frame, narrow, local).items) if (i.moveIndex !== undefined) offered.add(i.moveIndex);
          assert.deepEqual([...offered].sort((a, b) => a - b), frame.legalMoves.map((_, i) => i), where);
          for (const i of scene.items) if (i.onto) for (const id of i.onto) assert.ok(scene.items.some((x: any) => x.id === id && x.dropTarget), `${where}: ${i.id} onto ${id}`);
          seen.add(v.phase);
        }
  assert.equal(seen.size, 6);
});

test('a hand lies in melds, by rank, by suit or as its player lays it, and a new card goes on the end', () => {
  const hand = ['AC', '2C', '3C', 'KD', '5D', '5H', '5S', '9H', 'KC', '2S'];
  const by = (local: string, cards = hand, no = 0) => arranged(cards, held(local), no).map((x: any) => x.card);
  assert.deepEqual(arranged(hand, held(null), 0).slice(0, 6).map((x: any) => x.meld), [0, 0, 0, 1, 1, 1]);
  assert.deepEqual(by('rank|||||').slice(0, 3), ['AC', '2C', '2S']);
  assert.deepEqual(by('suit|||||').slice(0, 4), ['AC', '2C', '3C', 'KC']);
  const own = [...hand].reverse();
  const mine = keep({ sort: 'own', chosen: '', at: '', lifted: false, hand: 0, own });
  assert.deepEqual(by(mine), own);
  assert.deepEqual(by(mine, [...hand.slice(1), '7H']), [...own.slice(0, -1), '7H']);
  assert.notDeepEqual(by(mine, hand, 1), own, 'a new hand is sorted afresh');
});

test('a card dragged onto another takes its place, on either player’s turn', async () => {
  for (const rec of (await positions('drag-1', undefined, 6)).slice(1, 5)) {
    const frame = await frameFor(host, rec, 's0');
    const first = draw(frame, true).items.filter((i: any) => i.id.startsWith('hand:'));
    const up = draw(frame, true, first[0].lifts);
    const gap = up.items.find((i: any) => i.id === 'gap:4');
    assert.ok(gap.select && first[0].onto.includes('gap:4') && first[0].draggable);
    const after = draw(frame, true, gap.select).items.filter((i: any) => i.id.startsWith('hand:')).map((i: any) => i.card);
    const cards = first.map((i: any) => i.card);
    assert.deepEqual(after, [...cards.slice(1, 5), cards[0], ...cards.slice(5)]);
  }
});

test('a card can be lifted and placed by tap or keyboard in every phase, and cleared by second press, sort or next turn', async () => {
  const seen = new Set<string>();
  const all = await positions('fit-1');
  const nextFrameBySeq = new Map<number, Frame>();
  for (const [idx, rec] of all.entries()) {
    for (const viewer of ['s0', 's1'] as const) {
      const frame = await frameFor(host, rec, viewer);
      const v = viewOf(frame);
      if (v.phase === 'show' || v.phase === 'over') continue;
      const mine = frame.activeSeats.includes(viewer);
      const key = mine ? v.phase : 'wait';
      if (seen.has(key)) continue;
      if (!['offer', 'draw', 'discard', 'layoff', 'wait'].includes(key)) continue;
      seen.add(key);

      for (const narrow of [true, false]) {
        const base = draw(frame, narrow);
        const hand = base.items.filter((i: any) => i.id.startsWith('hand:'));
        const cards = hand.map((i: any) => i.card);
        assert.ok(hand.length >= 5, key);
        assert.equal(base.items.find((i: any) => i.id === 'reorder'), undefined, `${key}: no reorder plate before choosing`);

        let liftedLocal: string;
        if (key === 'discard' || key === 'layoff') {
          // Choosing a card exposes the reorder plate without a move; activating it lifts the card.
          assert.ok(hand[0].select && hand[0].move, `${key}: hand card has move and select`);
          const chosen = draw(frame, narrow, hand[0].select, hand[0].move);
          const reorder = chosen.items.find((i: any) => i.id === 'reorder');
          assert.ok(reorder && reorder.select && reorder.move === undefined, `${key}: reorder plate uses select without move`);
          if (narrow) {
            const px = 390 / chosen.width;
            assert.ok(reorder.w * px >= 44 && reorder.h * px >= 44, `${key}: reorder plate >= 44 px on 390 px phone`);
          }
          liftedLocal = reorder.select;
        } else {
          // Outside discard/layoff, pressing a hand card lifts it directly via select.
          assert.ok(hand[0].select && hand[0].move === undefined, `${key}: hand card lifts directly via select`);
          liftedLocal = hand[0].select;
        }

        const up = draw(frame, narrow, liftedLocal);
        assert.equal(up.items.find((i: any) => i.id === 'reorder'), undefined, `${key}: reorder plate hidden while lifted`);
        const liftedItem = up.items.find((i: any) => i.id === `hand:${cards[0]}`);
        assert.ok(liftedItem.selected && liftedItem.select && liftedItem.move === undefined, `${key}: lifted card is selected and pressable to cancel`);
        for (const other of up.items.filter((i: any) => i.id.startsWith('hand:') && i.id !== liftedItem.id)) {
          assert.equal(other.select, undefined, `${key}: other hand cards have no select while lifted`);
          assert.equal(other.move, undefined, `${key}: other hand cards have no move while lifted`);
        }
        // Gaps are emitted after hand cards and align to lay[i].y (same y as non-raised cards, and pressable for every other slot).
        const lastHandIdx = up.items.findLastIndex((i: any) => i.id.startsWith('hand:'));
        const firstGapIdx = up.items.findIndex((i: any) => i.id.startsWith('gap:'));
        assert.ok(firstGapIdx > lastHandIdx, `${key}: gaps emitted after hand cards`);
        assert.equal(up.items.find((i: any) => i.id === 'gap:0').select, undefined, `${key}: lifted card slot gap is not pressable`);
        const gap4 = up.items.find((i: any) => i.id === 'gap:4');
        assert.ok(gap4.select, `${key}: gap:4 is pressable`);
        const baseCard4 = base.items.find((i: any) => i.id === `hand:${cards[4]}`);
        assert.ok(gap4.y >= baseCard4.y && gap4.y <= baseCard4.y + (narrow ? 8 : 16), `${key}: gap:4 sits at lay[4].y`);

        // Placing onto gap:4 reorders the hand and clears lifted.
        const placed = draw(frame, narrow, gap4.select);
        assert.deepEqual(placed.items.filter((i: any) => i.id.startsWith('hand:')).map((i: any) => i.card), [...cards.slice(1, 5), cards[0], ...cards.slice(5)], key);
        assert.equal(placed.items.find((i: any) => i.id === 'gap:4').select, undefined, `${key}: lifted cleared after placing`);

        // Activating the lifted card a second time cancels the lift.
        const cancelled = draw(frame, narrow, liftedItem.select);
        assert.equal(cancelled.items.find((i: any) => i.id === 'gap:4').select, undefined, `${key}: second press clears lift`);

        // Pressing sort clears the lift.
        const sort = up.items.find((i: any) => i.id === 'sort');
        const resorted = draw(frame, narrow, sort.select);
        assert.equal(resorted.items.find((i: any) => i.id === 'gap:4').select, undefined, `${key}: sort clears lift`);

        // Advancing to a later turn clears the lift.
        const later = all.slice(idx + 1).find((r) => (r.state as unknown as State).turns.length !== v.turns.length);
        if (later) {
          const nextFrame = nextFrameBySeq.get(later.seq) ?? (await frameFor(host, later, viewer));
          nextFrameBySeq.set(later.seq, nextFrame);
          const nextScene = draw(nextFrame, narrow, liftedLocal);
          assert.equal(nextScene.items.find((i: any) => i.id.startsWith('gap:') && i.select !== undefined), undefined, `${key}: turn change clears lift`);
        }
      }
    }
  }
  assert.deepEqual([...seen].sort(), ['discard', 'draw', 'layoff', 'offer', 'wait']);
});

test('the move log is in plain words, and said aloud without signs', () => {
  const say = (e: object) => [describeEvent(e as GameEvent, names), sayEvent(e as GameEvent, names)];
  assert.deepEqual(say({ type: 'gin-rummy.take', card: '8D' }), ['took Eight of diamonds (8♦)', 'took Eight of diamonds']);
  assert.deepEqual(say({ type: 'gin-rummy.draw' }), ['drew from the stock', 'drew from the stock']);
  assert.deepEqual(say({ type: 'gin-rummy.drew', card: 'AS' })[0], 'Your new card is Ace of spades (A♠)');
  assert.deepEqual(say({ type: 'gin-rummy.knock', card: 'KS', seat: 's1', gin: false, deadwood: 4 })[1], 'knocked with 4, discarding King of spades');
  assert.deepEqual(say({ type: 'gin-rummy.knock', card: 'KS', seat: 's1', gin: true, deadwood: 0 })[1], 'went gin, discarding King of spades');
  const over = { type: 'gin-rummy.hand-over', hand: 2, how: 'undercut', winner: 's1', points: 28, bonus: 25, scores: { s0: 4, s1: 40 } };
  assert.deepEqual(say(over), ['Hand 2: Maya +28 for an undercut, now 40', 'Hand 2: Maya plus 28 for an undercut, now 40']);
  assert.deepEqual(say({ type: 'gin-rummy.hand-over', hand: 3, how: 'void', winner: null }), ['Hand 3: the stock ran out, so nobody scores', 'Hand 3: the stock ran out, so nobody scores']);
  assert.deepEqual(say({ type: 'turn-timeout' }), [null, null]);
});

test('the story gives the margin and names hands that were won', async () => {
  for (const seed of ['story-1', 'story-2', 'story-3']) {
    const { frame } = await finished(game, 2, seed);
    const told = (await story(frame)) as GameStory;
    const [most, least] = Object.values(viewOf(frame).scores).sort((a, b) => b - a);
    assert.equal(told.how, `By ${most - least}, ${most} to ${least}`);
    assert.ok(told.turns.length && told.best[frame.outcome!.winners[0]]);
    for (const t of told.turns) assert.ok(frame.log.find((e) => e.seq === t.seq)!.events.some((e) => e.type === 'gin-rummy.hand-over' && t.text.startsWith(`{${e.winner}}`)), t.text);
  }
});
