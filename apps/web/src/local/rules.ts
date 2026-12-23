// The kernel's GameHost for a table on this device: every rules call goes to that game's worker (page.ts).
import type { GameHost } from '@boardgamecommons/core';
import type { LocalGame } from './games.ts';
import { openRules } from './page.ts';

type Waiting = { done(value: any): void; fail(e: Error): void };
type Engine = { port: MessagePort; close(): void; waiting: Map<number, Waiting> };

/** A host stops a move after 25 ms of computing and a bot after a second. A phone is slower and nobody else waits for it, so this
 * only ends rules that will never answer. */
const STUCK_MS = 20_000;
/** The most text one call may return, in UTF-8, as on a host (packages/sandbox/src/realm.ts). */
const MAX_RESULT_BYTES = 1024 * 1024;
const tooLong = (text: string) => text.length * 3 > MAX_RESULT_BYTES && new TextEncoder().encode(text).length > MAX_RESULT_BYTES;
const engines = new Map<string, Engine>();
let nextId = 1;

function engineFor(game: LocalGame): Engine {
  let engine = engines.get(game.versionId);
  if (!engine) {
    const waiting = new Map<number, Waiting>();
    engine = { ...openRules(game.rules), waiting };
    engine.port.onmessage = ({ data }: MessageEvent<{ id: number; value?: string; error?: string }>) => {
      const w = waiting.get(data.id);
      waiting.delete(data.id);
      if (typeof data.value !== 'string') return w?.fail(new Error(String(data.error ?? 'The rules gave no answer.').slice(0, 1000)));
      if (tooLong(data.value)) return w?.fail(new Error("The game's rules returned more than 1 MiB of text."));
      w?.done(JSON.parse(data.value));
    };
    engines.set(game.versionId, engine);
  }
  return engine;
}

function call(game: LocalGame, op: string, args: object): Promise<any> {
  return new Promise((done, fail) => {
    const engine = engineFor(game);
    const id = nextId++;
    const timer = setTimeout(() => {
      // The worker can't be interrupted, so it goes, with everything asked of it.
      engines.delete(game.versionId);
      engine.close();
      for (const w of engine.waiting.values()) w.fail(new Error("The game's rules took too long and were stopped."));
      engine.waiting.clear();
    }, STUCK_MS);
    const settle = <T,>(f: (v: T) => void) => (v: T) => (clearTimeout(timer), f(v));
    engine.waiting.set(id, { done: settle(done), fail: settle(fail) });
    engine.port.postMessage({ id, op, args: JSON.stringify(args) });
  });
}

export const rulesHost = (game: LocalGame): GameHost => ({
  setup: (seats, rngSeed, options) => call(game, 'setup', { seats, rngSeed, options }),
  apply: (state, seat, move, rngSeed) => call(game, 'apply', { state, seat, move, rngSeed }),
  view: (state, seat) => call(game, 'view', { state, seat }),
  status: (state) => call(game, 'status', { state }),
  bot: (state, seat, rngSeed, difficulty) => call(game, 'bot', { state, seat, rngSeed, ...(difficulty ? { difficulty } : {}) }),
  abandon: (state, seat) => call(game, 'abandon', { state, seat }),
});
