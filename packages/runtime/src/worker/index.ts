// Runs inside workerd. One MatchRoom Durable Object per table: it owns the MatchRecord, persists it to its
// own SQLite storage after every accepted action, talks to seats over hibernatable WebSockets, and runs the
// rules through env.SANDBOX (a Node function in the control plane). No timers: the turn clock is an alarm.
import { DurableObject } from 'cloudflare:workers';
import { act, botMove, frameFor, frameFromView, playBotsWithStatus, startMatch, stateHash } from '@boardgamecommons/core';
import type { Action, ChatMessage, ClientMessage, GameEvent, GameHost, Json, MatchRecord, SeatId, ServerMessage, Status } from '@boardgamecommons/core';

interface Env {
  ROOMS: any;
  SANDBOX: { fetch(url: string, init: object): Promise<Response> };
  TELEMETRY: { fetch(url: string, init: object): Promise<Response> };
  INTERNAL_KEY: string;
}
type Meta = { tableId?: string; turnSeconds?: number; timerPhase?: string; timerSeconds?: number | null; revoked?: string };

const BOT_CPU_MS = 1000;
// One room action may chain this many bot moves; a game whose bots never yield stalls instead of hogging the room.
const MAX_BOT_MOVES = 5000;
const CHAT_MAX_LENGTH = 500;
const CHAT_HISTORY_LIMIT = 100;

class RulesError extends Error {}

export class MatchRoom extends DurableObject<Env> {
  rec: MatchRecord | null | undefined;
  meta: Meta | undefined;
  chain: Promise<unknown> = Promise.resolve();

  constructor(ctx: any, env: Env) {
    super(ctx, env);
    this.ctx.storage.sql.exec(`CREATE TABLE IF NOT EXISTS kv (k TEXT PRIMARY KEY, v TEXT NOT NULL);
      CREATE TABLE IF NOT EXISTS actions (n INTEGER PRIMARY KEY AUTOINCREMENT, seq INTEGER NOT NULL, kind TEXT NOT NULL, body TEXT NOT NULL);
      CREATE TABLE IF NOT EXISTS chat (id INTEGER PRIMARY KEY AUTOINCREMENT, seat TEXT NOT NULL, text TEXT NOT NULL, ts INTEGER NOT NULL);`);
  }

  /** Room work runs one job at a time: sandbox calls are awaits, and two moves must not interleave. */
  run<T>(job: () => Promise<T>): Promise<T> {
    const p = this.chain.then(job);
    this.chain = p.catch(() => {});
    return p;
  }

  get(k: string): any {
    const row = this.ctx.storage.sql.exec('SELECT v FROM kv WHERE k = ?', k).toArray()[0];
    return row ? JSON.parse(row.v as string) : null;
  }

  put(k: string, v: unknown) {
    this.ctx.storage.sql.exec('INSERT OR REPLACE INTO kv (k, v) VALUES (?, ?)', k, JSON.stringify(v));
  }

  load(): MatchRecord | null {
    if (this.rec === undefined) {
      this.rec = this.get('rec');
      // The snapshot holds no log; the log is the action rows, with each undo row dropping the last move.
      if (this.rec) {
        const log: MatchRecord['log'] = [];
        for (const r of this.ctx.storage.sql.exec('SELECT kind, body FROM actions ORDER BY n').toArray())
          r.kind === 'undo' ? log.pop() : log.push(JSON.parse(r.body as string));
        this.rec.log = log;
      }
    }
    this.meta ??= this.get('meta') ?? {};
    return this.rec!;
  }

  host(version: string): GameHost {
    const call = async (op: string, args: object, cpuMs?: number): Promise<any> => {
      const res = await this.env.SANDBOX.fetch('http://sandbox/run', { method: 'POST', body: JSON.stringify({ version, op, args: JSON.stringify(args), cpuMs }) });
      const body = (await res.json()) as { value?: string; error?: string };
      if (!res.ok) throw new RulesError(body.error ?? `The rules sandbox answered ${res.status}.`);
      return JSON.parse(body.value!);
    };
    return {
      // Setup and bots are the room's own one-off work, not a player's move, so they get the larger budget.
      setup: (seats, rngSeed, options) => call('setup', { seats, rngSeed, options }, BOT_CPU_MS),
      apply: (state, seat, move, rngSeed) => call('apply', { state, seat, move, rngSeed }),
      view: (state, seat) => call('view', { state, seat }),
      status: (state) => call('status', { state }),
      bot: (state, seat, rngSeed) => call('bot', { state, seat, rngSeed }, BOT_CPU_MS),
      abandon: (state, seat) => call('abandon', { state, seat }),
    };
  }

  /** Bots move until a human must act. A bot the sandbox refuses stalls the table rather than losing the human's move. */
  async bots(host: GameHost, rec: MatchRecord, initialStatus?: Status): Promise<{ rec: MatchRecord; status?: Status }> {
    try {
      return await playBotsWithStatus(host, rec, MAX_BOT_MOVES, initialStatus);
    } catch (e) {
      console.error(`bots stalled at seq ${rec.seq}: ${(e as Error).message}`);
      return { rec, status: initialStatus };
    }
  }

  /** Persists `next` (new action rows plus a log-free snapshot) in one synchronous block, so it commits atomically,
   * then reports it to the playtest analytics (R-6). Only a commit reports, so an idle room still writes nothing. */
  async commit(host: GameHost, prev: MatchRecord | null, next: MatchRecord, knownStatus?: Status, prevStatus?: Status) {
    const status = knownStatus ?? await host.status(next.state);
    const { outcome } = status;
    const over = !!outcome;
    const sql = this.ctx.storage.sql;
    const old = prev?.log ?? [];
    let k = 0;
    while (k < old.length && k < next.log.length && old[k] === next.log[k]) k++;
    for (const e of old.slice(k).reverse()) sql.exec('INSERT INTO actions (seq, kind, body) VALUES (?, ?, ?)', e.seq, 'undo', JSON.stringify({ seat: e.seat }));
    for (const e of next.log.slice(k)) sql.exec('INSERT INTO actions (seq, kind, body) VALUES (?, ?, ?)', e.seq, e.kind ?? 'move', JSON.stringify(e));
    this.put('rec', { ...next, log: [] }); // the log is already in the action rows above
    this.rec = next;
    const effectiveTurnSeconds = status.turnSeconds !== undefined ? status.turnSeconds : (this.meta!.turnSeconds ?? null);
    const nextPhase = status.phaseKey;
    if (over || !effectiveTurnSeconds) {
      await this.ctx.storage.deleteAlarm();
      if (this.meta!.timerPhase !== undefined || this.meta!.timerSeconds !== null) {
        this.meta = { ...this.meta, timerPhase: undefined, timerSeconds: null };
        this.put('meta', this.meta);
      }
    } else {
      const currentAlarm = await this.ctx.storage.getAlarm();
      const hasRunningAlarm = currentAlarm !== null && currentAlarm > Date.now();
      let preserve = false;
      if (prev && hasRunningAlarm && this.meta!.timerSeconds === effectiveTurnSeconds) {
        if (nextPhase !== undefined) {
          preserve = this.meta!.timerPhase === nextPhase;
        } else if (next.log.length > prev.log.length) {
          const prior = prevStatus ?? await host.status(prev.state);
          preserve =
            status.activeSeats.length > 0 &&
            status.activeSeats.length < prior.activeSeats.length &&
            status.activeSeats.every((s) => prior.activeSeats.includes(s));
        }
      }
      if (!preserve) {
        await this.ctx.storage.setAlarm(Date.now() + effectiveTurnSeconds * 1000);
      }
      if (this.meta!.timerPhase !== nextPhase || this.meta!.timerSeconds !== effectiveTurnSeconds) {
        this.meta = { ...this.meta, timerPhase: nextPhase, timerSeconds: effectiveTurnSeconds };
        this.put('meta', this.meta);
      }
    }
    try {
      const body = JSON.stringify({ tableId: this.meta!.tableId, moves: next.log.length, winners: outcome?.winners ?? null });
      await this.env.TELEMETRY.fetch('http://telemetry/commit', { method: 'POST', body });
    } catch (e) {
      console.error(`analytics report failed: ${(e as Error).message}`); // the move is committed; only its statistic is lost
    }
  }

  send(ws: WebSocket, msg: ServerMessage) {
    try {
      ws.send(JSON.stringify(msg));
    } catch {} // the socket closed while the room was working
  }

  chatHistory(): ChatMessage[] {
    return this.ctx.storage.sql
      .exec('SELECT seat, text, ts FROM chat ORDER BY id ASC')
      .toArray()
      .map((r) => ({ seat: r.seat as SeatId, text: r.text as string, ts: Number(r.ts) }));
  }

  appendChat(seat: SeatId, text: string): ChatMessage {
    const ts = Date.now();
    const sql = this.ctx.storage.sql;
    sql.exec('INSERT INTO chat (seat, text, ts) VALUES (?, ?, ?)', seat, text, ts);
    sql.exec('DELETE FROM chat WHERE id NOT IN (SELECT id FROM chat ORDER BY id DESC LIMIT ?)', CHAT_HISTORY_LIMIT);
    return { seat, text, ts };
  }

  broadcastMessage(msg: ServerMessage) {
    const payload = JSON.stringify(msg);
    for (const ws of this.ctx.getWebSockets() as WebSocket[]) {
      try {
        ws.send(payload);
      } catch {}
    }
  }

  async broadcast(host: GameHost, rec: MatchRecord) {
    const bySeat = new Map<SeatId, WebSocket[]>();
    for (const ws of this.ctx.getWebSockets() as WebSocket[]) {
      const { seat } = (ws as any).deserializeAttachment() as { seat: SeatId };
      const sockets = bySeat.get(seat);
      if (sockets) sockets.push(ws);
      else bySeat.set(seat, [ws]);
    }
    if (!bySeat.size) return;
    const results = await Promise.allSettled(
      Array.from(bySeat, async ([seat, sockets]) => ({
        sockets,
        payload: JSON.stringify({ t: 'frame', frame: await frameFor(host, rec, seat) }),
      })),
    );
    let firstError: unknown;
    let hasError = false;
    for (const result of results) {
      if (result.status === 'fulfilled') {
        for (const ws of result.value.sockets) {
          try {
            ws.send(result.value.payload);
          } catch {}
        }
      } else if (!hasError) {
        firstError = result.reason;
        hasError = true;
      }
    }
    if (hasError) throw firstError;
  }

  revokedMessage(): ServerMessage {
    return { t: 'revoked', reason: this.meta!.revoked! };
  }

  async fetch(req: Request): Promise<Response> {
    const path = new URL(req.url).pathname.split('/'); // /room/<tableId>/<op>
    const op = path.at(-1);
    if (op === 'ws') {
      const seat = req.headers.get('x-bgc-seat')!;
      const pair = new WebSocketPair();
      const [client, server] = Object.values(pair);
      this.ctx.acceptWebSocket(server);
      (server as any).serializeAttachment({ seat });
      void this.run(async () => {
        const rec = this.load();
        if (!rec) return server.close(1011, 'no match');
        if (this.meta!.revoked) {
          this.send(server, this.revokedMessage());
          return server.close(4410, 'revoked');
        }
        this.send(server, { t: 'frame', frame: await frameFor(this.host(rec.version), rec, seat) });
        const history = this.chatHistory();
        if (history.length > 0) this.send(server, { t: 'chat-history', messages: history });
      }).catch((e) => this.send(server, { t: 'error', error: (e as Error).message }));
      return new Response(null, { status: 101, webSocket: client } as ResponseInit);
    }
    return this.run(async () => {
      const rec = this.load();
      if (op === 'init') {
        if (rec) return Response.json({ error: 'This table has already started.' }, { status: 409 });
        const init = (await req.json()) as { version: string; seats: SeatId[]; bots: SeatId[]; seed: string; turnSeconds?: number };
        this.meta = { tableId: path[2], ...(init.turnSeconds ? { turnSeconds: init.turnSeconds } : {}) };
        const host = this.host(init.version);
        let settled: { rec: MatchRecord; status?: Status };
        try {
          settled = await this.bots(host, await startMatch(host, init));
        } catch (e) {
          return Response.json({ error: (e as Error).message }, { status: 422 });
        }
        this.put('meta', this.meta);
        await this.commit(host, null, settled.rec, settled.status);
        return Response.json({ seq: settled.rec.seq });
      }
      if (!rec) return Response.json({ error: 'No such table.' }, { status: 404 });
      const host = this.host(rec.version);
      if (op === 'ballot') {
        const { key, entries } = await req.json() as { key: string; entries: { seat: SeatId; choice: number }[] };
        const view = await host.view(rec.state, null);
        // The key covers seq and the public view, so a ballot offered before an undo never applies to the one after it.
        if (this.meta!.revoked || view.outcome || !view.tableBallot || key !== frameFromView(rec, null, view).tableBallot?.key)
          return Response.json({ error: 'The ballot has changed. Check the table and try again.' }, { status: 409 });
        const expected = view.activeSeats.filter(seat => !rec.bots.includes(seat));
        const votes = new Map(entries.map(entry => [entry.seat, entry.choice]));
        if (votes.size !== entries.length || votes.size !== expected.length || expected.some(seat => !votes.has(seat)))
          return Response.json({ error: 'Include one ballot for every delegate still due to vote.' }, { status: 400 });

        // Use the room queue and commit only after every move has passed the normal rules.
        let next = rec;
        const initialStatus: Status = {
          activeSeats: view.activeSeats,
          outcome: view.outcome,
          ...(view.publicReplay === false ? { publicReplay: false } : {}),
          ...(view.turnSeconds !== undefined ? { turnSeconds: view.turnSeconds } : {}),
          ...(view.phaseKey !== undefined ? { phaseKey: view.phaseKey } : {}),
        };
        let status: Status | undefined = initialStatus;
        for (const seat of expected) {
          const choice = view.tableBallot.choices[votes.get(seat)!];
          if (!choice) return Response.json({ error: 'Choose a valid ballot option.' }, { status: 400 });
          const result = await act(host, next, seat, { kind: 'move', move: choice.move }, [], status);
          if (!result.ok) return Response.json({ error: result.error }, { status: 409 });
          next = result.rec;
          status = undefined;
        }
        const settled = await this.bots(host, next, status);
        await this.commit(host, rec, settled.rec, settled.status, initialStatus);
        await this.broadcast(host, settled.rec);
        return Response.json({ seq: settled.rec.seq });
      }
      if (op === 'abandon') {
        if (this.meta!.revoked) return Response.json({ error: `This game version was withdrawn: ${this.meta!.revoked}` }, { status: 410 });
        const { seat } = (await req.json()) as { seat: SeatId };
        if (typeof seat !== 'string' || !rec.seats.includes(seat)) return Response.json({ error: 'No such seat at this table.' }, { status: 400 });
        let res;
        try {
          res = await act(host, rec, seat, { kind: 'abandon' });
        } catch (e) {
          return Response.json({ error: (e as Error).message }, { status: 422 });
        }
        if (!res.ok) return Response.json({ error: res.error }, { status: 409 });
        const settled = await this.bots(host, res.rec);
        await this.commit(host, rec, settled.rec, settled.status);
        await this.broadcast(host, settled.rec);
        return Response.json({ seq: settled.rec.seq, seat });
      }
      if (op === 'spectate') return Response.json(await frameFor(host, rec, null));
      if (op === 'log') {
        const visible = (events: GameEvent[]) => events.filter((e) => !e.visibleTo);
        return Response.json({ log: rec.log.map((e) => ({ seq: e.seq, seat: e.seat, events: visible(e.events), clientMoveId: e.clientMoveId })) });
      }
      if (op === 'replay') {
        const status = await host.status(rec.state);
        if (status.publicReplay === false) return Response.json({ error: 'This game keeps its raw replay private.' }, { status: 403 });
        if (!status.outcome) return Response.json({ error: 'This match is still in play, so its replay is not public yet.' }, { status: 409 });
        return Response.json({ version: rec.version, seats: rec.seats, bots: rec.bots, seed: rec.seed, log: rec.log, finalHash: stateHash(rec.state) });
      }
      if (op === 'revoke') {
        const { reason } = (await req.json()) as { reason: string };
        this.meta = { ...this.meta, revoked: reason };
        this.put('meta', this.meta);
        await this.ctx.storage.deleteAlarm();
        for (const ws of this.ctx.getWebSockets() as WebSocket[]) {
          this.send(ws, this.revokedMessage());
          try {
            ws.close(4410, 'revoked');
          } catch {}
        }
        return Response.json({ ok: true });
      }
      return Response.json({ error: 'Unknown room operation.' }, { status: 404 });
    });
  }

  async webSocketMessage(ws: WebSocket, data: string | ArrayBuffer) {
    const { seat } = (ws as any).deserializeAttachment() as { seat: SeatId };
    let msg: ClientMessage;
    try {
      msg = JSON.parse(typeof data === 'string' ? data : new TextDecoder().decode(data));
    } catch {
      return this.send(ws, { t: 'error', error: 'That message was not valid JSON.' });
    }
    const clientMoveId = msg && msg.t === 'move' && typeof msg.clientMoveId === 'string' ? msg.clientMoveId : undefined;
    await this.run(async () => {
      const rec = this.load();
      if (!rec) return;
      if (this.meta!.revoked) return this.send(ws, this.revokedMessage());
      if (msg?.t === 'chat') {
        if (typeof msg.text !== 'string') return this.send(ws, { t: 'error', error: 'Chat message must be text.' });
        const text = msg.text.trim();
        if (!text) return this.send(ws, { t: 'error', error: 'Type a message to send.' });
        if (text.length > CHAT_MAX_LENGTH) return this.send(ws, { t: 'error', error: `Keep chat messages to ${CHAT_MAX_LENGTH} characters.` });
        const entry = this.appendChat(seat, text);
        this.broadcastMessage({ t: 'chat', ...entry });
        return;
      }
      const host = this.host(rec.version);
      if (msg?.t === 'sync') return this.send(ws, { t: 'frame', frame: await frameFor(host, rec, seat) });
      if (rec.bots.includes(seat)) return this.send(ws, { t: 'error', error: 'You have left this table.', clientMoveId });
      let action: Action;
      if (msg?.t === 'undo') action = { kind: 'undo' };
      else if (msg?.t === 'abandon') action = { kind: 'abandon' };
      else if (msg?.t === 'move' && 'move' in msg) action = { kind: 'move', move: msg.move as Json, clientMoveId };
      else return this.send(ws, { t: 'error', error: 'Send a move, an undo, a chat, an abandon or a sync message.' });
      let res;
      try {
        res = await act(host, rec, seat, action);
      } catch (e) {
        return this.send(ws, { t: 'error', error: (e as Error).message, clientMoveId });
      }
      if (!res.ok) return this.send(ws, { t: 'error', error: res.error, clientMoveId });
      if (res.duplicate) return this.send(ws, { t: 'frame', frame: await frameFor(host, rec, seat) });
      const settled = await this.bots(host, res.rec);
      await this.commit(host, rec, settled.rec, settled.status);
      await this.broadcast(host, settled.rec);
    }).catch((e) => this.send(ws, { t: 'error', error: (e as Error).message, clientMoveId }));
  }

  async webSocketClose(ws: WebSocket, code: number, reason: string) {
    try {
      ws.close(code, reason);
    } catch {}
  }

  /** The turn clock ran out: the game's bot moves for every human seat that was due, logged as a timeout. */
  async alarm() {
    await this.run(async () => {
      const rec = this.load();
      if (!rec || this.meta!.revoked) return;
      // This job may have queued behind a commit that reset the clock; then the turn it fired for is over.
      const due = await this.ctx.storage.getAlarm();
      if (due !== null && due > Date.now()) return;
      const host = this.host(rec.version);
      let next = rec;
      const initialStatus = await host.status(rec.state);
      const effectiveTurnSeconds = initialStatus.turnSeconds !== undefined ? initialStatus.turnSeconds : (this.meta!.turnSeconds ?? null);
      if (initialStatus.outcome || !effectiveTurnSeconds) return;
      let status: Status | undefined = initialStatus;
      for (const seat of initialStatus.activeSeats.filter((s) => !rec.bots.includes(s))) {
        const current: Status = status ?? await host.status(next.state);
        status = current;
        if (!current.activeSeats.includes(seat)) continue;
        const timeout: GameEvent = { type: 'turn-timeout', seat };
        const res = await act(host, next, seat, { kind: 'move', move: await botMove(host, next, seat) }, [timeout], current);
        if (res.ok) {
          next = res.rec;
          status = undefined;
        }
      }
      const settled = await this.bots(host, next, status);
      await this.commit(host, rec, settled.rec, settled.status, initialStatus);
      await this.broadcast(host, settled.rec);
    });
  }
}

export default {
  async fetch(req: Request, env: Env): Promise<Response> {
    if (req.headers.get('x-bgc-key') !== env.INTERNAL_KEY) return new Response('forbidden', { status: 403 });
    const m = new URL(req.url).pathname.match(/^\/room\/([A-Za-z0-9_-]+)\/[a-z]+$/);
    if (!m) return new Response('not found', { status: 404 });
    return env.ROOMS.get(env.ROOMS.idFromName(m[1])).fetch(req);
  },
};
