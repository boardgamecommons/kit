// Moves made in several taps: a piece, then a square, then a facing. The rules still list whole moves; this narrows that list one field at a
// time, so nothing on the table can offer a step that leads to no legal move. Pure logic over frame.legalMoves, so node can test it.
import { canonicalJson, type Json } from '@boardgamecommons/core';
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
   * `settle` may pick one of the moves left, such as the one that keeps its facing: it is proposed at once and the rest can be changed.
   * Taking the proposal back (Esc, or a tap elsewhere) keeps the first choice, the piece in hand, and asks for the rest again. */
  tap<K extends keyof M & string>(field: K, value: M[K], settle?: (left: M[]) => M | undefined): Pick<Item, 'select' | 'move' | 'moveIndex' | 'selected'>;
}

/** A move is its fields and values, in whatever order they were written, as the kernel compares them. */
const same = (a: unknown, b: unknown) => a === b || (a !== undefined && b !== undefined && canonicalJson(a as Json) === canonicalJson(b as Json));

/** `fields` are the move's fields in the order a player chooses them. `local` is the model's third argument. A choice lasts until anything
 * happens at the table; where players choose at the same time, pass `turn`, such as the round, so a rival's move does not take the piece out
 * of your hand. */
export function choose<M extends { [key: string]: Json }>({ frame, pending }: Choosing, local: string | null, fields: (keyof M & string)[], turn: string | number = frame.seq): Choice<M> {
  const legal = frame.legalMoves as M[];
  const fits = (picks: Partial<M>) => legal.filter((m) => fields.every((f) => !(f in picks) || same(m[f], picks[f])));
  let picked: Partial<M> = {};
  const waiting = pending && legal.find((m) => same(m, pending));
  if (waiting) picked = Object.fromEntries(fields.map((f) => [f, waiting[f]])) as Partial<M>;
  else if (local?.startsWith('{')) {
    // A choice belongs to the turn it was made in: the same piece is not still in hand on your next one.
    const was = JSON.parse(local) as { turn: string | number; picks: Partial<M>; proposed?: boolean };
    if (was.turn === turn)
      // A choice that proposed a move, with no move waiting now, was taken back.
      for (const f of was.proposed ? fields.slice(0, -1).slice(0, 1) : fields) {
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
      // Whatever `settle` hands back, only one of the legal moves left is proposed.
      const pick = fields.indexOf(field) === fields.length - 1 ? left[0] : settle?.(left);
      const move = pick && left.find((m) => same(m, pick));
      return {
        select: JSON.stringify({ turn, picks, ...(move ? { proposed: true } : {}) }),
        selected: field in picked && same(picked[field], value),
        ...(move ? { move, moveIndex: legal.indexOf(move) } : {}),
      };
    },
  };
}

/** Test a model from a fresh frame. Follow local selections and return legal moves with no matching target. */
export function unreachableMoves(legal: readonly Json[], itemsAt: (local: string | null) => readonly Pick<Item, 'select' | 'move' | 'moveIndex' | 'unseen'>[]): Json[] {
  const choices = new Set<string | null>([null]);
  const found = new Set<number>();
  for (const local of choices) {
    for (const item of itemsAt(local)) {
      if (item.unseen) continue;
      if (item.select !== undefined && item.move === undefined) choices.add(item.select);
      if (item.moveIndex !== undefined && item.move !== undefined && same(legal[item.moveIndex], item.move)) found.add(item.moveIndex);
    }
    if (found.size === legal.length) break;
  }
  return legal.filter((_, i) => !found.has(i));
}
