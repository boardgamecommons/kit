// Dedicated browser Web Worker for deterministic client-side replay.
// Loads the match version's rules.js via importScripts() (compatible with strict script-src 'self' CSP)
// and reconstructs read-only Frames off the UI thread.
import type { Frame, GameHost, SeatId } from '@boardgamecommons/core';
import { createReplayEngine, type ReplayEngine, type ReplayPayload } from './replay-engine.ts';

declare function importScripts(...urls: string[]): void;

type BgcEntry = (op: string, argsJson: string) => string;

export type ReplayWorkerRequest =
  | {
      id: number;
      t: 'init';
      rulesUrl: string;
      payload: ReplayPayload;
      seat: SeatId | null;
      seatNames?: Record<SeatId, string>;
      initialMove?: number;
    }
  | {
      id: number;
      t: 'seek';
      moveIndex: number;
    };

export type ReplayWorkerResponse =
  | { id: number; t: 'ready'; totalMoves: number; finalHash: string; moveIndex: number; frame: Frame }
  | { id: number; t: 'frame'; moveIndex: number; frame: Frame }
  | { id: number; t: 'error'; error: string };

let engine: ReplayEngine | null = null;
let loadedRulesUrl: string | null = null;

function createBundleHost(entry: BgcEntry): GameHost {
  const call = async (op: string, args: object): Promise<any> => JSON.parse(entry(op, JSON.stringify(args)));
  return {
    setup: (seats, rngSeed, options) => call('setup', { seats, rngSeed, options }),
    apply: (state, seat, move, rngSeed) => call('apply', { state, seat, move, rngSeed }),
    view: (state, seat) => call('view', { state, seat }),
    status: (state) => call('status', { state }),
    bot: (state, seat, rngSeed) => call('bot', { state, seat, rngSeed }),
    abandon: (state, seat) => call('abandon', { state, seat }),
    secretAudiences: (state) => call('secretAudiences', { state }),
    secrets: (state, seat) => call('secrets', { state, seat }),
  };
}

function loadRulesBundle(rulesUrl: string): BgcEntry {
  const parsed = new URL(rulesUrl, self.location.href);
  if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
    throw new Error('Invalid rules bundle URL.');
  }
  const resolved = parsed.href;
  if (loadedRulesUrl !== resolved || typeof (globalThis as { __bgc?: unknown }).__bgc !== 'function') {
    (globalThis as { __bgc?: unknown }).__bgc = undefined;
    importScripts(resolved);
    loadedRulesUrl = resolved;
  }
  const entry = (globalThis as { __bgc?: unknown }).__bgc;
  if (typeof entry !== 'function') {
    throw new Error('The game rules bundle did not initialise a replay entry point.');
  }
  return entry as BgcEntry;
}

const workerScope = self as unknown as {
  onmessage: ((e: MessageEvent<ReplayWorkerRequest>) => void) | null;
  postMessage(msg: ReplayWorkerResponse): void;
};

workerScope.onmessage = async (event: MessageEvent<ReplayWorkerRequest>) => {
  const msg = event.data;
  try {
    if (msg.t === 'init') {
      const entry = loadRulesBundle(msg.rulesUrl);
      const host = createBundleHost(entry);
      engine = createReplayEngine(host, msg.payload, {
        seat: msg.seat,
        seatNames: msg.seatNames,
      });
      const { totalMoves, finalHash } = await engine.init();
      const moveIndex = Math.max(0, Math.min(totalMoves, msg.initialMove ?? 0));
      const frame = await engine.frameAt(moveIndex);
      workerScope.postMessage({ id: msg.id, t: 'ready', totalMoves, finalHash, moveIndex, frame });
      return;
    }
    if (msg.t === 'seek') {
      if (!engine) throw new Error('Replay session is not initialised.');
      const moveIndex = Math.max(0, Math.min(engine.totalMoves, Math.floor(msg.moveIndex)));
      const frame = await engine.frameAt(moveIndex);
      workerScope.postMessage({ id: msg.id, t: 'frame', moveIndex, frame });
      return;
    }
  } catch (e) {
    const error = e instanceof Error ? e.message : 'Replay worker failed.';
    workerScope.postMessage({ id: msg.id, t: 'error', error });
  }
};
