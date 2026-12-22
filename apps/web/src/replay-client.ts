// Main-thread client for the dedicated replay Web Worker with per-request timeout guards.
import type { Frame, SeatId } from '@boardgamecommons/core';
import type { ReplayPayload } from './replay-engine.ts';
import type { ReplayWorkerRequest, ReplayWorkerResponse } from './replay-worker.ts';

const INIT_TIMEOUT_MS = 15_000;
const SEEK_TIMEOUT_MS = 5_000;

export interface ReplayClient {
  init(params: {
    rulesUrl: string;
    payload: ReplayPayload;
    seat: SeatId | null;
    seatNames?: Record<SeatId, string>;
    initialMove?: number;
  }): Promise<{ totalMoves: number; finalHash: string; moveIndex: number; frame: Frame }>;
  seek(moveIndex: number): Promise<{ moveIndex: number; frame: Frame }>;
  terminate(): void;
}

type PendingRequest = {
  resolve: (msg: ReplayWorkerResponse) => void;
  reject: (err: Error) => void;
  timer: ReturnType<typeof setTimeout>;
};

export function createReplayClient(workerUrl = '/replay-worker.js'): ReplayClient {
  const worker = new Worker(workerUrl);
  const pending = new Map<number, PendingRequest>();
  let nextId = 1;
  let closed = false;

  const failAll = (err: Error) => {
    for (const [id, req] of pending) {
      clearTimeout(req.timer);
      pending.delete(id);
      req.reject(err);
    }
  };

  worker.onmessage = (event: MessageEvent<ReplayWorkerResponse>) => {
    const msg = event.data;
    const req = pending.get(msg.id);
    if (!req) return;
    clearTimeout(req.timer);
    pending.delete(msg.id);
    if (msg.t === 'error') req.reject(new Error(msg.error));
    else req.resolve(msg);
  };

  worker.onerror = (event) => {
    const err = new Error(event.message || 'The replay worker encountered an error.');
    closed = true;
    failAll(err);
  };

type ReplayWorkerRequestPayload =
  | Omit<Extract<ReplayWorkerRequest, { t: 'init' }>, 'id'>
  | Omit<Extract<ReplayWorkerRequest, { t: 'seek' }>, 'id'>;

  function send(request: ReplayWorkerRequestPayload, timeoutMs: number): Promise<ReplayWorkerResponse> {
    if (closed) return Promise.reject(new Error('Replay worker was closed.'));
    const id = nextId++;
    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => {
        pending.delete(id);
        closed = true;
        worker.terminate();
        const err = new Error('Replay timed out while reconstructing the match state.');
        failAll(err);
        reject(err);
      }, timeoutMs);
      pending.set(id, { resolve, reject, timer });
      worker.postMessage({ ...request, id } as ReplayWorkerRequest);
    });
  }

  return {
    async init(params) {
      const res = await send({ t: 'init', ...params }, INIT_TIMEOUT_MS);
      if (res.t !== 'ready') throw new Error('Unexpected replay worker response.');
      return { totalMoves: res.totalMoves, finalHash: res.finalHash, moveIndex: res.moveIndex, frame: res.frame };
    },
    async seek(moveIndex) {
      const res = await send({ t: 'seek', moveIndex }, SEEK_TIMEOUT_MS);
      if (res.t !== 'frame') throw new Error('Unexpected replay worker response.');
      return { moveIndex: res.moveIndex, frame: res.frame };
    },
    terminate() {
      if (closed) return;
      closed = true;
      failAll(new Error('Replay exited.'));
      worker.terminate();
    },
  };
}
