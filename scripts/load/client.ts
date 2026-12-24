// Players and tables for the load and spike scripts, over the same HTTP API and sockets a browser uses, so they run
// against any host address.
import { randomUUID } from 'node:crypto';
import type { Frame, Json, LogEntry, ServerMessage } from '@boardgamecommons/core';
import { bundleGame } from '../../packages/cli/src/bundle.ts';

export class HostError extends Error {
  status: number;
  constructor(status: number, message: string) {
    super(message);
    this.status = status;
  }
}

export type Access = {
  /** A Designer's token: it publishes, and its tables and seats don't count against one visitor's limits. */
  token?: string;
  adminSecret?: string;
  /** Sent with every request, for a site that asks for something at the door. */
  cookie?: string;
};

export class Host {
  readonly url: string;
  readonly access: Access;
  constructor(url: string, access: Access = {}) {
    this.url = url.replace(/\/+$/, '');
    this.access = access;
  }

  async call(method: string, path: string, body?: unknown, bearer = this.access.token): Promise<any> {
    const shown = path.replace(/[0-9a-f]{32}/, '<table>');
    const res = await fetch(`${this.url}/api/v1/${path}`, {
      method,
      headers: {
        // A person doesn't share a connection with the next one. Sharing also loses calls now and then: a host may close an idle
        // connection just as the next call is sent on it.
        connection: 'close',
        ...(body === undefined ? {} : { 'content-type': 'application/json' }),
        ...(bearer ? { authorization: `Bearer ${bearer}` } : {}),
        ...(this.access.cookie ? { cookie: this.access.cookie } : {}),
      },
      body: body === undefined ? undefined : JSON.stringify(body),
    }).catch((e: Error) => {
      throw new HostError(0, `${method} ${shown}: no answer (${(e.cause as { code?: string } | undefined)?.code ?? e.message})`);
    });
    const text = await res.text();
    let answer: any = {};
    try {
      answer = JSON.parse(text);
    } catch {}
    if (!res.ok) throw new HostError(res.status, `${method} ${shown}: ${res.status} ${answer.error ?? text.slice(0, 200)}`);
    return answer;
  }

  /** Makes a Designer with the admin secret when no token was given. A Reference host needs neither. */
  async signIn(name: string) {
    if (!this.access.token && this.access.adminSecret) this.access.token = (await this.call('POST', 'designers', { name }, this.access.adminSecret)).token;
  }

  /** Bundles and publishes a game folder. `manifest` replaces fields of its bgc.json. */
  async publish(dir: string, seats: { minSeats: number; maxSeats: number }, manifest: object = {}): Promise<{ versionId: string; linkToken: string }> {
    const game = await bundleGame(dir);
    return this.call('POST', 'publish', {
      manifest: { licence: 'Apache-2.0', assetLicences: ['CC0-1.0'], ...game.manifest, ...seats, ...manifest },
      files: Object.fromEntries(Object.entries(game.files).map(([path, bytes]) => [path, Buffer.from(bytes).toString('base64')])),
    });
  }

  /** One browser id for every table, so a run uses one of a private link's tester places. */
  table = (linkToken: string, seats: number, bots: number[] = [], more: object = {}): Promise<{ tableId: string }> =>
    this.call('POST', 'tables', { linkToken, seats, bots, testerId: 'bgc-load', ...more });
  join = (tableId: string, nickname: string): Promise<{ seat: string; token: string }> =>
    this.call('POST', `tables/${tableId}/join`, { nickname, testerId: 'bgc-load' });
  /** Sends a voice note, or fetches one, and throws unless the host took it. */
  async voice(tableId: string, token: string, id: string, recording?: Uint8Array<ArrayBuffer>): Promise<Uint8Array> {
    const form = new FormData();
    form.set('note', JSON.stringify({ id, levels: Array(32).fill(0.5), screams: [] }));
    if (recording) form.set('file', new Blob([recording]));
    const res = await fetch(`${this.url}/api/v1/tables/${tableId}/voice${recording ? '' : `/${id}`}`, { method: recording ? 'POST' : 'GET', headers: { connection: 'close', authorization: `Bearer ${token}` }, ...(recording && { body: form }) });
    const answer = new Uint8Array(await res.arrayBuffer());
    if (!res.ok) throw new HostError(res.status, `a voice note: ${res.status} ${new TextDecoder().decode(answer.slice(0, 200))}`);
    return answer;
  }
  log = async (tableId: string): Promise<LogEntry[]> => (await this.call('GET', `tables/${tableId}/log`)).log;

  socket(tableId: string, token?: string): WebSocket {
    const url = `${this.url.replace(/^http/, 'ws')}/api/v1/tables/${tableId}/ws${token ? `?token=${token}` : ''}`;
    // Node's WebSocket takes headers; the DOM's type doesn't know.
    return new WebSocket(url, (this.access.cookie ? { headers: { cookie: this.access.cookie } } : undefined) as unknown as string[]);
  }
}

/** Slow 4G, as the Platform's browser tests have it: 150 ms there and back, 1.6 Mbit/s down. */
export const SLOW = { rttMs: 150, bytesPerMs: 200 };

export type Move = { id: string; seat: string; move: Json; fromSeq: number; sentAt: number; ms?: number; dropped: boolean; resent: number };
type Options = {
  slow?: boolean;
  /** Every message as it arrived. */
  heard?: (text: string, msg: ServerMessage) => void;
  onFrame?: (frame: Frame) => void;
};

/** One seat (or, without a token, a spectator) that reconnects and sends an unanswered move again, as the shell does. */
export class Player {
  readonly host: Host;
  readonly tableId: string;
  readonly seat: string | null;
  frame?: Frame;
  moves: Move[] = [];
  pending?: Move;
  errors: string[] = [];
  reconnects = 0;
  /** How many times this player saw somebody else's hand move. */
  hands = 0;
  private token?: string;
  private options: Options;
  private ws?: WebSocket;
  private closed = false;
  private lineFreeAt = 0;
  private onTheLine: (() => void)[] = [];
  private waiting = new Set<{ until: (frame: Frame) => boolean; done: (frame: Frame) => void }>();

  constructor(host: Host, tableId: string, held: { seat: string; token: string } | null, options: Options = {}) {
    this.host = host;
    this.tableId = tableId;
    this.seat = held?.seat ?? null;
    this.token = held?.token;
    this.options = options;
  }

  connect(): this {
    const ws = (this.ws = this.host.socket(this.tableId, this.token));
    // A line that has gone dead delivers nothing, so whatever a replaced socket still says is ignored.
    ws.addEventListener('message', ({ data }) => this.later(String(data).length, () => this.ws === ws && this.hear(String(data))));
    ws.addEventListener('error', () => {}); // 'close' follows
    ws.addEventListener('close', ({ code, reason }) => {
      if (this.ws !== ws || this.closed) return;
      if (code >= 4000) return void this.errors.push(`the host closed the seat: ${code} ${reason}`);
      this.back(500);
    });
    return this;
  }

  private back(ms: number) {
    this.reconnects++;
    this.ws = undefined;
    setTimeout(() => this.closed || this.connect(), ms);
  }

  /** Runs `fn` when a message of this size would have crossed this player's line. Messages keep their order: when this process runs late,
   * Node can fire a later timer before an earlier one, so each timer takes whichever message has waited longest. */
  private later(bytes: number, fn: () => void) {
    if (!this.options.slow) return fn();
    const now = performance.now();
    this.lineFreeAt = Math.max(this.lineFreeAt, now) + bytes / SLOW.bytesPerMs;
    this.onTheLine.push(fn);
    setTimeout(() => this.onTheLine.shift()!(), this.lineFreeAt - now + SLOW.rttMs / 2);
  }

  private hear(text: string) {
    const msg = JSON.parse(text) as ServerMessage;
    this.options.heard?.(text, msg);
    if (msg.t === 'error') {
      this.errors.push(msg.error);
      if (msg.clientMoveId === this.pending?.id) this.pending = undefined;
    }
    if (msg.t === 'hand') this.hands++;
    if (msg.t !== 'frame') return;
    const first = !this.frame || msg.logFromSeq === undefined;
    this.frame = msg.frame;
    const { pending } = this;
    if (pending) {
      if (msg.frame.log.some((e) => e.seat === this.seat && e.seq > pending.fromSeq)) {
        pending.ms = performance.now() - pending.sentAt;
        this.pending = undefined;
      }
      // Back on a new line. The move goes again even when the host has it: it must count once.
      if (first && pending.dropped) this.transmit(pending);
    }
    for (const w of [...this.waiting]) if (w.until(msg.frame)) (this.waiting.delete(w), w.done(msg.frame));
    this.options.onFrame?.(msg.frame);
  }

  private transmit(m: Move) {
    m.resent++;
    const { ws } = this;
    const text = JSON.stringify({ t: 'move', move: m.move, clientMoveId: m.id });
    const send = () => ws?.readyState === WebSocket.OPEN && ws.send(text);
    if (this.options.slow) setTimeout(send, SLOW.rttMs / 2);
    else send();
  }

  /** Points at a place on the bare table, as a finger that moves does many times a second. */
  point(x: number, y: number) {
    if (this.ws?.readyState === WebSocket.OPEN) this.ws.send(JSON.stringify({ t: 'touch', at: { x, y } }));
  }

  /** Sends a move. With `drop`, the line goes dead straight after and the player is back `drop` ms later. */
  play(move: Json, drop?: number) {
    const m: Move = { id: randomUUID(), seat: this.seat!, move, fromSeq: this.frame!.seq, sentAt: performance.now(), dropped: drop !== undefined, resent: -1 };
    this.moves.push(m);
    this.pending = m;
    this.transmit(m);
    if (drop === undefined) return;
    const { ws } = this;
    this.back(drop);
    setTimeout(() => ws?.close(), this.options.slow ? SLOW.rttMs / 2 + 1 : 0);
  }

  until(what: string, until: (frame: Frame) => boolean, ms = 30_000): Promise<Frame> {
    if (this.frame && until(this.frame)) return Promise.resolve(this.frame);
    return new Promise((done, fail) => {
      const timer = setTimeout(() => (this.waiting.delete(w), fail(new Error(`timed out waiting for ${what}${this.errors.length ? `; last error: ${this.errors.at(-1)}` : ''}`))), ms);
      const w = { until, done: (frame: Frame) => (clearTimeout(timer), done(frame)) };
      this.waiting.add(w);
    });
  }

  close() {
    this.closed = true;
    this.ws?.close();
  }
}

export const percentile = (list: number[], p: number) => [...list].sort((a, b) => a - b)[Math.max(0, Math.ceil(list.length * p) - 1)] ?? NaN;
export const wait = (ms: number) => new Promise<void>((done) => setTimeout(done, ms));

/** Runs `job` over a list, `at` at a time. */
export async function each<T, R>(list: T[], at: number, job: (item: T, i: number) => Promise<R>): Promise<R[]> {
  const out: R[] = [];
  let next = 0;
  await Promise.all(Array.from({ length: Math.min(at, list.length) }, async () => {
    while (next < list.length) {
      const i = next++;
      out[i] = await job(list[i], i);
    }
  }));
  return out;
}
