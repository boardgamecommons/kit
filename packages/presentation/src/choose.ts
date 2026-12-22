// Moves made in several taps: a piece, then a square, then a facing. The rules still list whole moves; this narrows that list one field at a
// time, so nothing on the table can offer a step that leads to no legal move. Pure logic over frame.legalMoves, so node can test it.
import type { Json } from '@boardgamecommons/core';
import type { Item } from './scene.ts';

/** What `model` is given: this much of ToGame. */
export interface Choosing { frame: { seq: number; legalMoves: Json[] }; pending: Json }

export interface Choice<M> {
  /** What has been chosen so far, in order. The whole move once one is waiting for Confirm. */
  picked: Partial<M>;
  /** The field to choose now. It stays on the last one while a whole move waits, so that may still be changed. */
  field: keyof M & string;
  /** A whole move is waiting for Confirm. */
  whole: boolean;
  /** The legal moves that would remain after choosing `value` for `field`, keeping the fields before it. */
  after<K extends keyof M & string>(field: K, value: M[K]): M[];
  /** Spread into an item: a tap, a drop or Enter on it chooses `value`. Empty when no legal move has it. When later fields are still open,
   * `settle` may pick one of the moves left, such as the one that keeps its facing: it is proposed at once and the rest can be changed. */
  tap<K extends keyof M & string>(field: K, value: M[K], settle?: (left: M[]) => M | undefined): Pick<Item, 'select' | 'move' | 'moveIndex' | 'selected'>;
}

const same = (a: unknown, b: unknown) => JSON.stringify(a) === JSON.stringify(b);

/** `fields` are the move's fields in the order a player chooses them. `local` is the model's third argument. */
export function choose<M extends { [key: string]: Json }>({ frame, pending }: Choosing, local: string | null, fields: (keyof M & string)[]): Choice<M> {
  const legal = frame.legalMoves as M[];
  const fits = (picks: Partial<M>) => legal.filter((m) => fields.every((f) => !(f in picks) || same(m[f], picks[f])));
  let picked: Partial<M> = {};
  const waiting = pending && legal.find((m) => same(m, pending));
  if (waiting) picked = Object.fromEntries(fields.map((f) => [f, waiting[f]])) as Partial<M>;
  else if (local?.startsWith('{')) {
    // A choice belongs to the turn it was made in: the same piece is not still in hand on your next one.
    const was = JSON.parse(local) as { seq: number; picks: Partial<M> };
    if (was.seq === frame.seq)
      for (const f of fields) {
        if (!(f in was.picks) || !fits({ ...picked, [f]: was.picks[f] }).length) break;
        picked[f] = was.picks[f];
      }
  }
  const before = (field: string): Partial<M> => Object.fromEntries(fields.slice(0, fields.indexOf(field)).filter((f) => f in picked).map((f) => [f, picked[f]])) as Partial<M>;
  const after: Choice<M>['after'] = (field, value) => fits({ ...before(field), [field]: value } as Partial<M>);
  return {
    picked,
    field: fields.find((f) => !(f in picked)) ?? fields[fields.length - 1],
    whole: Boolean(waiting),
    after,
    tap(field, value, settle) {
      const left = after(field, value);
      if (!left.length) return {};
      const picks = { ...before(field), [field]: value };
      const move = fields.indexOf(field) === fields.length - 1 ? left[0] : settle?.(left);
      return {
        select: JSON.stringify({ seq: frame.seq, picks }),
        selected: field in picked && same(picked[field], value),
        ...(move ? { move, moveIndex: legal.indexOf(move) } : {}),
      };
    },
  };
}
