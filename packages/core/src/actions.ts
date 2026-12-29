import type { Json, SeatId } from './types.ts';

export type PhysicalIntent =
  | { kind: 'DealCard'; to: SeatId; ref?: string; card?: string }
  | { kind: 'BidContract'; seat: SeatId; contract: string }
  | { kind: 'TransferToken'; token: string; from: string; to: string; count: number }
  | { kind: 'FlipTile'; tile: string; face: string }
  | { kind: 'RollDice'; values: number[] }
  | { kind: 'FlickDisc'; disc: string; dx: number; dy: number }
  | { kind: 'PegCollision'; disc: string; peg: string }
  | { kind: 'CustomEvent'; name: string; data: Json };

/** Index into MatchRecord.seats, or a permission granted by the host. */
export type ViewerPermission = number | { seat: SeatId } | 'spectator-redacted' | 'spectator-omniscient' | 'replay-postgame';

export type PlayerInput<T extends Json> = { seat: SeatId; prompt: string; choices: [T, ...T[]] };
export function playerInput<T extends Json>(seat: SeatId, prompt: string, ...choices: [T, ...T[]]): PlayerInput<T> {
  return { seat, prompt, choices };
}

/** Persist a stable item id and a snapshot of any values needed after removal. */
export type DeferredAction<T extends Json> = { sourceId: string; action: T; input?: PlayerInput<Json> };
export type DeferredActionsQueue<T extends Json> = DeferredAction<T>[];

export function defer<T extends Json>(queue: DeferredActionsQueue<T>, next: DeferredAction<T>, interrupt = false): DeferredActionsQueue<T> {
  const snapshot = JSON.parse(JSON.stringify(next));
  return interrupt ? [snapshot, ...queue] : [...queue, snapshot];
}
