// The slice of the workerd API the room uses, for tsc only (no @cloudflare/workers-types dependency).
declare module 'cloudflare:workers' {
  export function waitUntil(promise: Promise<unknown>): void;
  interface SqlCursor {
    toArray(): Record<string, unknown>[];
  }
  export interface DurableObjectState {
    storage: {
      sql: { exec(query: string, ...bindings: unknown[]): SqlCursor };
      setAlarm(at: number): Promise<void>;
      deleteAlarm(): Promise<void>;
      getAlarm(): Promise<number | null>;
      deleteAll(): Promise<void>;
      transactionSync<T>(fn: () => T): T;
    };
    acceptWebSocket(ws: WebSocket): void;
    getWebSockets(): WebSocket[];
    waitUntil(promise: Promise<unknown>): void;
  }
  export class DurableObject<Env = unknown> {
    ctx: DurableObjectState;
    env: Env;
    constructor(ctx: DurableObjectState, env: Env);
  }
  export class WorkerEntrypoint<Env = unknown> {
    ctx: unknown;
    env: Env;
    constructor(ctx: unknown, env: Env);
  }
}

declare class WebSocketPair {
  0: WebSocket;
  1: WebSocket;
}

interface Scheduler {
  wait(ms: number): Promise<void>;
}
