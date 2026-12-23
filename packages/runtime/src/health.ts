// `GET health`: whether a table could be played right now (boardgamecommons#100). It asks what a move needs: the
// catalogue, a room that can save, and the rules sandbox. The room is one kept for this, so no player's table is woken.
import type { Catalog } from './catalog.ts';
import { fault, log } from './log.ts';

/** Both the room's name and the version its sandbox call asks for. No table or version can have it. */
export const HEALTH = 'health';
/** The rules the sandbox runs for it, so that a fault in a game or in the bundle store does not read as a fault in the sandbox. */
export const HEALTH_RULES = 'globalThis.__bgc = () => "well";';
export const HEALTH_VALUE = 'well';

/** Null means it could not be asked, because the part before it failed. */
export type Health = { ok: boolean; catalogue: boolean; room: boolean; rules: boolean | null };

/** Anyone may ask, so an answer stands for this long however often they do. */
const STANDS_MS = 10_000;
const GIVE_UP_MS = 5_000;
const answers = new WeakMap<Catalog, { at: number; answer: Promise<Health> }>();

type Ctx = { catalog: Catalog; room(tableId: string, op: string): Promise<{ status: number; body: any }> };

async function check({ catalog, room }: Ctx, request: string): Promise<Health> {
  const health: Health = { ok: false, catalogue: false, room: false, rules: null };
  let why: unknown;
  try {
    catalog.setting(HEALTH);
    health.catalogue = true;
  } catch (e) {
    why = e;
  }
  let timer: ReturnType<typeof setTimeout> | undefined;
  try {
    const slow = new Promise<never>((_, fail) => (timer = setTimeout(() => fail(new DOMException('', 'TimeoutError')), GIVE_UP_MS)));
    const { status, body } = await Promise.race([room(HEALTH, HEALTH), slow]);
    health.room = status === 200;
    if (health.room) health.rules = body.rules === true;
  } catch (e) {
    why ??= e;
  } finally {
    clearTimeout(timer);
  }
  health.ok = health.catalogue && health.room && health.rules === true;
  if (!health.ok) log('unwell', { request, op: !health.catalogue ? 'catalogue' : !health.room ? 'room' : 'rules', ...(why ? fault(why) : {}) });
  return health;
}

export function checkHealth(ctx: Ctx, request: string, now = Date.now()): { fresh: boolean; answer: Promise<Health> } {
  const last = answers.get(ctx.catalog);
  if (last && now - last.at < STANDS_MS) return { fresh: false, answer: last.answer };
  const answer = check(ctx, request);
  answers.set(ctx.catalog, { at: now, answer });
  return { fresh: true, answer };
}
