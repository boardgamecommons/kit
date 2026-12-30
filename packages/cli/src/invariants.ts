import { isDeepStrictEqual } from 'node:util';
import { act, botMove, frameFor, logSlice, type Game, type GameHost, type Json, type MatchRecord } from '@boardgamecommons/core';

/** Extra whole-match properties for bgc fuzz. Admission owns the seeded action model and replay. */
export function invariants(host: GameHost, fairBot = false) {
  let reported = false;
  let previous: MatchRecord;
  let checkedUndo = false;
  return async (rec: MatchRecord, seed: number, step: number) => {
    const fail = (message: string) => { throw new Error(`seed ${seed}, step ${step}: ${message}`); };
    if (step === 0) checkedUndo = false;
    const last = rec.log.at(-1);
    if (!checkedUndo && last && !rec.held && last.seq > rec.revealBarrierSeq && (await frameFor(host, rec, last.seat, { logAfterSeq: rec.seq })).canUndo) {
      const undo = await act(host, rec, last.seat, { kind: 'undo' });
      if (!undo.ok || !isDeepStrictEqual(undo.rec, previous)) return fail('undo did not restore the preceding record');
      const redo = await act(host, undo.rec, last.seat, { kind: 'move', move: last.move });
      if (!redo.ok || !isDeepStrictEqual(redo.rec, rec)) fail('redo changed the record or grew its history');
      checkedUndo = true;
    }
    previous = rec;
    if (rec.held) return;
    if (!step) {
      const { activeSeats } = await host.status(rec.state);
      for (const seat of activeSeats) {
        const [move] = (await host.view(rec.state, seat)).legalMoves;
        if (move === undefined) continue;
        const before = JSON.stringify(rec);
        const trial = () => act(host, rec, seat, { kind: 'move', move });
        const control = JSON.stringify(await trial());
        await botMove(host, rec, seat, 'easy');
        if (before !== JSON.stringify(rec) || control !== JSON.stringify(await trial())) fail('planning changed the live match or chance outcome');
        break;
      }
    }
    const audiences = Object.entries(await host.secretAudiences?.(rec.state) ?? {});
    for (const [index, seat] of [...rec.seats, null].entries()) {
      const hidden = new Set(await host.secrets?.(rec.state, seat) ?? []);
      for (const [token, seats] of audiences) if (seat === null || !seats.includes(seat)) hidden.add(token);
      if (!hidden.size) continue;
      const viewer = seat === null ? 'spectator-redacted' : index;
      const cursor = Math.max(0, rec.seq - 1);
      const visible = async (r: MatchRecord) => JSON.stringify([(await host.view(r.state, seat)).view, logSlice(r, viewer, cursor)]);
      // Permute declared secret identities, including private events, without changing counts.
      const tokens = [...hidden];
      const swaps = new Map(tokens.map((t, i) => [t, tokens.length === 1 ? t + '-hidden' : tokens[(i + 1) % tokens.length]]));
      const mutate = <T>(value: T): T => JSON.parse(JSON.stringify(value, (_, v) => swaps.get(v) ?? v));
      // A public play can name a card which was dealt again this step. Keep public history fixed.
      const log = rec.log.slice(-1).map((e) => ({ ...e, events: e.events.map((event) =>
        event.visibleTo && (seat === null || !event.visibleTo.includes(seat)) ? mutate(event) : event) }));
      const altered = { ...rec, state: mutate(rec.state), log };
      if (seat !== null && !reported && (!step || fairBot) && (await host.view(rec.state, seat)).legalMoves.length) {
        if (!isDeepStrictEqual(await botMove(host, rec, seat, 'easy'), await botMove(host, altered, seat, 'easy'))) {
          const issue = `hidden state affected the bot for ${seat}`;
          if (fairBot) fail(issue);
          console.warn(`seed ${seed}, step ${step}: ${issue}`);
          reported = true;
        }
      }
      if (await visible(rec) !== await visible(altered)) return `hidden information changed the view or log of ${seat ?? 'a spectator'}`;
    }
  };
}

/** Check before hostOf normalises the result, while a lossy conversion is still observable. */
export function checkSerialisation(game: Game): Game {
  function check(state: Json) {
    if (!isDeepStrictEqual(state, JSON.parse(JSON.stringify(state)))) throw new Error('State changed after JSON round trip');
    return state;
  }
  return {
    ...game,
    setup: (args) => check(game.setup(args)),
    applyMove(...args) {
      const result = game.applyMove(...args);
      if (result.ok) check(result.state);
      return result;
    },
  };
}
