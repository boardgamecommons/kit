import assert from 'node:assert/strict';
import { test } from 'node:test';
import chess from '@boardgamecommons/game-chess';
import hearts from '@boardgamecommons/game-hearts';
import hex from '@boardgamecommons/game-hex';
import crokinole from '@boardgamecommons/game-crokinole';
import go from '@boardgamecommons/game-go';
import backgammon from '@boardgamecommons/game-backgammon';
import cribbage from '@boardgamecommons/game-cribbage';
import draughts from '@boardgamecommons/game-draughts';
import loadedWords from '@boardgamecommons/game-loaded-words';
import millrace from '@boardgamecommons/game-millrace';
import dominoes from '@boardgamecommons/game-dominoes';
import euchre from '@boardgamecommons/game-euchre';
import bridge from '@boardgamecommons/game-bridge';
import ginRummy from '@boardgamecommons/game-gin-rummy';
import ohHell from '@boardgamecommons/game-oh-hell';
import fiveHundred from '@boardgamecommons/game-five-hundred';
import reversi from '@boardgamecommons/game-reversi';
import shogi from '@boardgamecommons/game-shogi';
import spades from '@boardgamecommons/game-spades';
import terraces from '@boardgamecommons/game-terraces';
import xiangqi from '@boardgamecommons/game-xiangqi';
import {
  act, botMove, canonicalJson, createRng, frameFor, hostOf, playBots, replay, sha256Hex, startMatch, stateHash,
  type Game, type GameHost, type Json, type MatchInit, type SeatId,
} from '../src/index.ts';

const GAMES: Game[] = [hearts as unknown as Game, hex as unknown as Game, terraces as unknown as Game, go, reversi as unknown as Game, chess, xiangqi, shogi, draughts, backgammon, spades as unknown as Game, cribbage as unknown as Game, loadedWords, euchre as unknown as Game, fiveHundred as unknown as Game, crokinole, dominoes as unknown as Game, ohHell as unknown as Game, bridge as unknown as Game, millrace as unknown as Game, ginRummy as unknown as Game];
const seatsOf = (game: Game): SeatId[] => Array.from({ length: game.maxSeats }, (_, i) => `s${i}`);
const seedHex = (suite: string, gameId: string, seed: number) => sha256Hex(`invariants:${suite}:${gameId}:${seed}`);
const failCtx = (gameId: string, seed: number, seq: number, msg: string) => `[${gameId} seed=${seed} seq=${seq}] ${msg}`;

async function pickMove(host: GameHost, state: Json, rng: ReturnType<typeof createRng>) {
  const { activeSeats, outcome } = await host.status(state);
  if (outcome) return null;
  const ready: { seat: SeatId; legal: Json[] }[] = [];
  for (const seat of activeSeats) {
    const { legalMoves } = await host.view(state, seat);
    if (legalMoves.length) ready.push({ seat, legal: legalMoves });
  }
  if (!ready.length) return null;
  const chosen = ready[rng.int(ready.length)];
  return { seat: chosen.seat, move: chosen.legal[rng.int(chosen.legal.length)], legal: chosen.legal };
}

test('undo barriers: randomized undo restores stateHash before reveals and is rejected after reveals', async () => {
  for (const game of GAMES) {
    const host = hostOf(game);
    const seats = seatsOf(game);
    let sawAcceptedUndo = false;
    let sawRevealBarrier = false;

    for (let seed = 0; seed < 5; seed++) {
      const rng = createRng(`undo:${game.id}:${seed}`);
      const init: MatchInit = { version: `${game.id}@0.0.0+inv`, seats, bots: [], seed: seedHex('undo', game.id, seed) };
      let rec = await startMatch(host, init);

      for (const viewer of [...seats, null]) {
        assert.equal((await frameFor(host, rec, viewer)).canUndo, false, failCtx(game.id, seed, rec.seq, `canUndo must be false at start for ${viewer}`));
      }
      assert.equal((await act(host, rec, seats[0], { kind: 'undo' })).ok, false, failCtx(game.id, seed, rec.seq, 'undo at seq 0 must be refused'));

      for (let step = 0; step < 120; step++) {
        const [prevHash, prevSeq, prevBarrier] = [stateHash(rec.state), rec.seq, rec.revealBarrierSeq];
        const picked = await pickMove(host, rec.state, rng);
        if (!picked) break;

        const applied = await act(host, rec, picked.seat, { kind: 'move', move: picked.move });
        assert.ok(applied.ok, failCtx(game.id, seed, rec.seq, `legal move refused: ${applied.ok ? '' : applied.error}`));
        const next = applied.rec;
        const last = next.log.at(-1)!;
        const status = await host.status(next.state);
        // Nobody can take back a roll they don't like, either.
        const shut = Boolean(last.reveal || last.drew);

        assert.equal(next.revealBarrierSeq, shut ? next.seq : prevBarrier, failCtx(game.id, seed, next.seq, 'revealBarrierSeq mismatch'));
        for (const viewer of [...seats, null]) {
          const canUndoExpected: boolean = !status.outcome && viewer === picked.seat && !shut;
          assert.equal((await frameFor(host, next, viewer)).canUndo, canUndoExpected, failCtx(game.id, seed, next.seq, `canUndo mismatch for ${viewer}`));
        }
        const other = seats.find((s) => s !== picked.seat)!;
        assert.equal((await act(host, next, other, { kind: 'undo' })).ok, false, failCtx(game.id, seed, next.seq, `non-mover ${other} must not undo`));

        if (status.outcome) {
          const refused = await act(host, next, picked.seat, { kind: 'undo' });
          assert.equal(refused.ok, false, failCtx(game.id, seed, next.seq, 'undo after outcome must be rejected'));
          rec = next;
        } else if (shut) {
          const refused = await act(host, next, picked.seat, { kind: 'undo' });
          assert.equal(refused.ok, false, failCtx(game.id, seed, next.seq, 'undo after reveal barrier must be rejected'));
          assert.ok(!refused.ok && refused.error.length > 0, failCtx(game.id, seed, next.seq, 'reveal refusal must include a reason'));
          sawRevealBarrier = true;
          rec = next;
        } else if (rng.int(3) === 0) {
          const undone = await act(host, next, picked.seat, { kind: 'undo' });
          assert.ok(undone.ok, failCtx(game.id, seed, next.seq, `undo before reveal barrier failed: ${undone.ok ? '' : undone.error}`));
          assert.equal(stateHash(undone.rec.state), prevHash, failCtx(game.id, seed, undone.rec.seq, 'undo did not restore exact stateHash'));
          assert.equal(undone.rec.seq, prevSeq, failCtx(game.id, seed, undone.rec.seq, 'undo did not restore seq'));
          assert.equal(undone.rec.revealBarrierSeq, prevBarrier, failCtx(game.id, seed, undone.rec.seq, 'undo did not restore revealBarrierSeq'));
          sawAcceptedUndo = true;
          const altMove = picked.legal[rng.int(picked.legal.length)];
          const reapplied = await act(host, undone.rec, picked.seat, { kind: 'move', move: altMove });
          assert.ok(reapplied.ok, failCtx(game.id, seed, undone.rec.seq, `move after undo refused: ${reapplied.ok ? '' : reapplied.error}`));
          rec = reapplied.rec;
        } else {
          rec = next;
        }
      }

      const replayed = await replay(host, init, rec.log);
      assert.equal(replayed.hash, stateHash(rec.state), failCtx(game.id, seed, rec.seq, 'replay diverged after undo fuzzing'));
    }

    // A turn of Backgammon throws the next player's dice, so it can't be undone. (Half a double could, but only a roll with over 1,200 ways
    // to play it is played in halves.) In Spades, Euchre, 500 and Bridge every call and card tells a partner something,
    // and in Oh Hell every rival, so none can be taken back.
    // Every flick of Crokinole wobbles, so none can be undone. Every card of Millrace shows the others its rain.
    if (['backgammon', 'spades', 'euchre', 'five-hundred', 'crokinole', 'oh-hell', 'bridge', 'millrace'].includes(game.id)) assert.equal(sawAcceptedUndo, false, failCtx(game.id, 0, 0, 'a final move was undone'));
    else assert.ok(sawAcceptedUndo, failCtx(game.id, 0, 0, 'never exercised an accepted undo'));
    // Hex, Go, Reversi, Chess, Chinese Chess, Shogi and Draughts hide nothing and have no dice.
    if (!['hex', 'go', 'reversi', 'chess', 'xiangqi', 'shogi', 'draughts'].includes(game.id)) assert.ok(sawRevealBarrier, failCtx(game.id, 0, 0, 'never encountered a reveal barrier'));
  }
});

test('simultaneous phases: partial submissions stay hidden and resolution is submission-order independent', async () => {
  let sawSimultaneous = false;

  for (const game of GAMES) {
    const host = hostOf(game);
    const seats = seatsOf(game);

    for (let seed = 0; seed < 5; seed++) {
      const rng = createRng(`simul:${game.id}:${seed}`);
      const init: MatchInit = { version: `${game.id}@0.0.0+inv`, seats, bots: [], seed: seedHex('simul', game.id, seed) };
      let rec = await startMatch(host, init);
      if ((await host.status(rec.state)).activeSeats.length <= 1) continue;
      sawSimultaneous = true;

      const baseRec = rec;
      const perSeatMoves = new Map<SeatId, Json[]>(seats.map((s) => [s, []]));

      // Fuzz partial submissions in a randomized interleaving across active seats.
      while ((await host.status(rec.state)).activeSeats.length > 1 || (rec.seq > baseRec.seq && !rec.log.at(-1)?.reveal)) {
        const status = await host.status(rec.state);
        if (status.outcome || !status.activeSeats.length) break;
        const seat = status.activeSeats[rng.int(status.activeSeats.length)];
        const { legalMoves } = await host.view(rec.state, seat);
        assert.ok(legalMoves.length > 0, failCtx(game.id, seed, rec.seq, `active seat ${seat} had no legal moves`));
        const move = legalMoves[rng.int(legalMoves.length)];
        perSeatMoves.get(seat)!.push(move);

        const res = await act(host, rec, seat, { kind: 'move', move });
        assert.ok(res.ok, failCtx(game.id, seed, rec.seq, `simultaneous move refused: ${res.ok ? '' : res.error}`));
        rec = res.rec;

        const nextStatus = await host.status(rec.state);
        if (nextStatus.activeSeats.length > 1 || !rec.log.at(-1)!.reveal) {
          const moveJson = JSON.stringify(move);
          for (const viewer of [...seats, null]) {
            if (viewer === seat) continue;
            const frame = await frameFor(host, rec, viewer);
            const payload = JSON.stringify({ view: frame.view, legalMoves: frame.legalMoves, tableBallot: frame.tableBallot, last: frame.log.at(-1) });
            for (const secret of await host.secrets!(rec.state, viewer)) {
              assert.ok(!payload.includes(JSON.stringify(secret)), failCtx(game.id, seed, rec.seq, `partial submission leaked secret ${secret} to ${viewer}`));
            }
            assert.ok(!payload.includes(moveJson), failCtx(game.id, seed, rec.seq, `partial submission ${moveJson} leaked to ${viewer}`));
          }
        }
        if (rec.log.at(-1)!.reveal) break;
      }

      // Replay the exact same per-seat submissions in two different seat-interleaving orders.
      const expectedHash = stateHash(rec.state);
      const expectedViews = new Map<SeatId | null, string>();
      for (const viewer of [...seats, null]) expectedViews.set(viewer, canonicalJson((await frameFor(host, rec, viewer)).view));

      for (const [mode, orderedSeats] of [['grouped', seats], ['reversed', [...seats].reverse()]] as const) {
        let alt = baseRec;
        for (const seat of orderedSeats) {
          for (const move of perSeatMoves.get(seat)!) {
            const res = await act(host, alt, seat, { kind: 'move', move });
            assert.ok(res.ok, failCtx(game.id, seed, alt.seq, `${mode} order move refused for ${seat}: ${res.ok ? '' : res.error}`));
            alt = res.rec;
          }
        }
        assert.equal(stateHash(alt.state), expectedHash, failCtx(game.id, seed, alt.seq, `${mode} submission order produced a different stateHash`));
        for (const viewer of [...seats, null]) {
          assert.equal(
            canonicalJson((await frameFor(host, alt, viewer)).view),
            expectedViews.get(viewer),
            failCtx(game.id, seed, alt.seq, `${mode} submission order changed view for ${viewer}`),
          );
        }
      }
    }
  }

  assert.ok(sawSimultaneous, '[invariants] expected at least one reference game to exercise a simultaneous phase');
});

test('seat abandonment: act abandon advances reveal barrier, blocks undo, preserves projections, and replays deterministically', async () => {
  for (const game of GAMES) {
    const host = hostOf(game);
    const seats = seatsOf(game);
    let sawAbandon = false;

    for (let seed = 0; seed < 5; seed++) {
      const rng = createRng(`abandon:${game.id}:${seed}`);
      const seedStr = seedHex('abandon', game.id, seed);
      const init: MatchInit = { version: `${game.id}@0.0.0+inv`, seats, bots: [], seed: seedStr };
      let rec = await startMatch(host, init);

      for (let step = 0, abandonAt = rng.int(35); step < abandonAt; step++) {
        const picked = await pickMove(host, rec.state, rng);
        if (!picked) break;
        const res = await act(host, rec, picked.seat, { kind: 'move', move: picked.move });
        assert.ok(res.ok, failCtx(game.id, seed, rec.seq, `pre-abandon move refused: ${res.ok ? '' : res.error}`));
        rec = res.rec;
      }

      const preStatus = await host.status(rec.state);
      if (preStatus.outcome) continue;
      sawAbandon = true;

      const abandonedSeat = seed % 2 === 0 && preStatus.activeSeats.length
        ? preStatus.activeSeats[rng.int(preStatus.activeSeats.length)]
        : seats[rng.int(seats.length)];

      const abandoned = await act(host, rec, abandonedSeat, { kind: 'abandon' });
      assert.ok(abandoned.ok, failCtx(game.id, seed, rec.seq, `abandon refused: ${abandoned.ok ? '' : abandoned.error}`));
      rec = abandoned.rec;
      assert.equal(rec.revealBarrierSeq, rec.seq, failCtx(game.id, seed, rec.seq, 'abandon must advance revealBarrierSeq'));
      assert.ok(rec.bots.includes(abandonedSeat), failCtx(game.id, seed, rec.seq, 'abandon must add seat to bots'));
      assert.equal(rec.log.at(-1)?.kind, 'abandon', failCtx(game.id, seed, rec.seq, 'abandon must log an abandon entry'));
      assert.equal(rec.log.at(-1)?.reveal, true, failCtx(game.id, seed, rec.seq, 'abandon log entry must set reveal: true'));

      const postStatus = await host.status(rec.state);
      for (const active of postStatus.activeSeats) {
        assert.ok(seats.includes(active), failCtx(game.id, seed, rec.seq, `unknown active seat ${active} after abandon`));
      }
      for (const viewer of [...seats, null]) {
        const frame = await frameFor(host, rec, viewer);
        assert.equal(frame.canUndo, false, failCtx(game.id, seed, rec.seq, `canUndo must be false after abandon for ${viewer}`));
        assert.notEqual(frame.view, undefined, failCtx(game.id, seed, rec.seq, `undefined view after abandon for ${viewer}`));
        assert.ok(Array.isArray(frame.legalMoves), failCtx(game.id, seed, rec.seq, `invalid legalMoves after abandon for ${viewer}`));
        if (!postStatus.outcome && viewer !== null && postStatus.activeSeats.includes(viewer)) {
          assert.ok(frame.legalMoves.length > 0, failCtx(game.id, seed, rec.seq, `active seat ${viewer} stuck after abandon`));
        }
        const shown = JSON.stringify({ view: frame.view, legalMoves: frame.legalMoves, tableBallot: frame.tableBallot });
        for (const secret of await host.secrets!(rec.state, viewer)) {
          assert.ok(!shown.includes(JSON.stringify(secret)), failCtx(game.id, seed, rec.seq, `abandon leaked secret ${secret} to ${viewer}`));
        }
      }
      const undoAfterAbandon = await act(host, rec, abandonedSeat, { kind: 'undo' });
      assert.equal(undoAfterAbandon.ok, false, failCtx(game.id, seed, rec.seq, 'post-abandon undo must be rejected'));

      for (let step = 0; step < 30; step++) {
        rec = await playBots(host, rec, 20);
        const picked = await pickMove(host, rec.state, rng);
        if (!picked) break;
        const res = await act(host, rec, picked.seat, { kind: 'move', move: picked.move });
        assert.ok(res.ok, failCtx(game.id, seed, rec.seq, `post-abandon move refused: ${res.ok ? '' : res.error}`));
        rec = res.rec;
      }

      const replayed = await replay(host, init, rec.log);
      assert.equal(replayed.hash, stateHash(rec.state), failCtx(game.id, seed, rec.seq, 'post-abandon replay diverged'));
    }

    assert.ok(sawAbandon, failCtx(game.id, 0, 0, 'never exercised seat abandonment'));
  }
});

test('bot determinism: playBots and botMove yield identical final stateHash across reruns and replay', async () => {
  for (const game of GAMES) {
    const host = hostOf(game);
    const seats = seatsOf(game);

    for (let seed = 0; seed < 3; seed++) {
      const init: MatchInit = { version: `${game.id}@0.0.0+inv`, seats, bots: seats, seed: seedHex('bots', game.id, seed) };
      const start = await startMatch(host, init);
      const [firstActive] = (await host.status(start.state)).activeSeats;
      const m1 = await botMove(host, start, firstActive);
      const m2 = await botMove(host, start, firstActive);
      assert.equal(canonicalJson(m1), canonicalJson(m2), failCtx(game.id, seed, start.seq, `botMove nondeterministic for ${firstActive}`));
      const stepped = await act(host, start, firstActive, { kind: 'move', move: m1 });
      assert.ok(stepped.ok, failCtx(game.id, seed, start.seq, `botMove produced refused move: ${stepped.ok ? '' : stepped.error}`));

      const run1 = await playBots(host, await startMatch(host, init), 2000);
      const run2 = await playBots(host, await startMatch(host, init), 2000);
      assert.ok((await host.status(run1.state)).outcome !== null, failCtx(game.id, seed, run1.seq, 'all-bot match did not finish'));
      for (const viewer of [...seats, null]) {
        assert.equal((await frameFor(host, run1, viewer)).canUndo, false, failCtx(game.id, seed, run1.seq, `post-outcome canUndo must be false for ${viewer}`));
      }
      const lastMover = run1.log.at(-1)!.seat;
      assert.equal((await act(host, run1, lastMover, { kind: 'undo' })).ok, false, failCtx(game.id, seed, run1.seq, 'post-outcome undo must be rejected'));
      assert.equal(run2.log.length, run1.log.length, failCtx(game.id, seed, run1.seq, 'all-bot rerun log length diverged'));
      assert.equal(stateHash(run2.state), stateHash(run1.state), failCtx(game.id, seed, run1.seq, 'all-bot rerun stateHash diverged'));

      const replayed = await replay(host, init, run1.log);
      assert.equal(replayed.hash, stateHash(run1.state), failCtx(game.id, seed, run1.seq, 'all-bot log replay diverged'));
    }
  }
});
