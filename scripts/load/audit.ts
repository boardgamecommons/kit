// What a load run must never show: a move that is missing, doubled or changed, and a hidden card at another seat.
import type { Frame, GameEvent, Json, LogEntry } from '@boardgamecommons/core';
import type { Move } from './client.ts';

/** Every move a player sent must be in the host's log once, under that seat. The log keeps the moves themselves private while a match runs, so only their ids are compared. */
export function lostMoves(sent: Pick<Move, 'id' | 'seat' | 'fromSeq'>[], log: LogEntry[]): string[] {
  const found: string[] = [];
  const byId = Map.groupBy(log, (e) => e.clientMoveId);
  for (const m of sent) {
    const entries = byId.get(m.id) ?? [];
    if (entries.length !== 1) found.push(`${m.seat}'s move after seq ${m.fromSeq} is in the log ${entries.length} times`);
    else if (entries[0].seat !== m.seat) found.push(`${m.seat}'s move after seq ${m.fromSeq} was logged as ${entries[0].seat}'s`);
  }
  return found;
}

/** Moves in the log for people's seats that no player sent. */
export function strangeMoves(sent: Pick<Move, 'id'>[], people: string[], log: LogEntry[]): string[] {
  const known = new Set(sent.map((m) => m.id));
  return log.filter((e) => people.includes(e.seat) && !known.has(e.clientMoveId ?? '')).map((e) => `${e.seat} never sent the move at seq ${e.seq}`);
}

type Heard = { hand: string[]; handNo: number; shown: Set<string>; publicEvents: string };
type HeartsView = { hand: string[]; handNo: number };

const strings = (v: Json | undefined, out = new Set<string>()): Set<string> => {
  if (typeof v === 'string') out.add(v);
  else if (v && typeof v === 'object') for (const x of Object.values(v)) strings(x as Json, out);
  return out;
};

/** One Hearts table's frames, seat by seat. The players' own hands say what the others may not see at the same moment,
 * so the check needs nothing from the host. */
export class HandAudit {
  found: string[] = [];
  /** How many times a hand was compared with what another viewer was sent. */
  compared = 0;
  private seatTokens: Map<string, string>;
  private at = new Map<number, Map<string, Heard>>();

  constructor(seatTokens: Map<string, string>) {
    this.seatTokens = seatTokens;
  }

  heard(viewer: string | null, text: string, frame?: Frame) {
    const who = viewer ?? 'a spectator';
    for (const [seat, token] of this.seatTokens) if (text.includes(token)) this.found.push(`${who} was sent ${seat}'s seat token`);
    if (!frame) return;
    if (frame.seat !== viewer) this.found.push(`${who} was sent ${frame.seat}'s frame at seq ${frame.seq}`);
    const newest = frame.log.filter((e) => e.seq === frame.seq).flatMap((e) => e.events);
    for (const e of frame.log) for (const event of e.events) {
      if (event.visibleTo && !(viewer && event.visibleTo.includes(viewer))) this.found.push(`${who} was sent a private event of seq ${e.seq}`);
    }
    const view = frame.view as HeartsView;
    let seen = this.at.get(frame.seq);
    if (!seen) this.at.set(frame.seq, (seen = new Map()));
    seen.set(who, {
      hand: view.hand,
      handNo: view.handNo,
      shown: strings([frame.view, frame.legalMoves]),
      publicEvents: JSON.stringify(newest.filter((e: GameEvent) => !e.visibleTo)),
    });
  }

  /** Compares every hand with what everybody else was shown at the same seq. */
  finish(): string[] {
    for (const [seq, seen] of this.at) {
      const [{ handNo }] = seen.values();
      const before = this.at.get(seq - 1)?.values().next().value;
      // The move that ends a hand also deals the next, so a card it names may be in a new hand.
      const sameDeal = before?.handNo === handNo;
      for (const [holder, { hand }] of seen) {
        if (!hand.length) continue;
        for (const [who, { shown, publicEvents }] of seen) {
          if (who === holder) continue;
          this.compared++;
          for (const card of hand) {
            if (shown.has(card)) this.found.push(`${who} was shown ${holder}'s ${card} at seq ${seq}`);
            else if (sameDeal && publicEvents.includes(JSON.stringify(card))) this.found.push(`the log told ${who} of ${holder}'s ${card} at seq ${seq}`);
          }
        }
      }
    }
    return this.found;
  }
}
