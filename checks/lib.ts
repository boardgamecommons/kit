// Shared helpers for the acceptance checks run by scripts/mvp-check.
// The checks use only these public surfaces, so a worker cannot pass a row by changing a check's helper:
//   packages/core/src/index.ts      kernel (hostOf, startMatch, act, frameFor, playBots, replay, stateHash, createRng)
//   packages/tabletop/src/index.ts  primitives and importComponents
//   packages/games/<name>/src/index.ts  default export: a Game
//   packages/runtime/src/stack.ts   startStack(): the local runtime (Miniflare rooms, control plane, shell, sandbox origin)
//   packages/cli/src/main.ts        the bgc CLI
//   HTTP API under stack.apiUrl, documented in packages/runtime/README.md
import { spawn, spawnSync } from 'node:child_process';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join as pathJoin, resolve } from 'node:path';
import type { Page } from 'playwright-core';
import type { ClientMessage, Frame, Game, ServerMessage } from '../packages/core/src/types.ts';
import type { Transcriber } from '../packages/runtime/src/voice.ts';

export const root = resolve(import.meta.dirname, '..');
export const GAMES = ['hearts', 'hex', 'terraces', 'reversi', 'chess'] as const;
/** The rest too, for the rows that need no push or share one: their options take the Reference host up to a minute to admit. Their tables in
 * a browser are in apps/web/test/go.test.ts, xiangqi.test.ts, shogi.test.ts, draughts.test.ts, backgammon.test.ts, loaded-words.test.ts, millrace.test.ts, crokinole.test.ts, oh-hell.test.ts and bridge.test.ts, and packages/presentation/test/drag.test.ts. */
export const EVERY_GAME = [...GAMES, 'go', 'xiangqi', 'shogi', 'draughts', 'backgammon', 'spades', 'cribbage', 'loaded-words', 'euchre', 'five-hundred', 'crokinole', 'dominoes', 'oh-hell', 'bridge', 'millrace', 'gin-rummy'] as const;
export type GameName = (typeof EVERY_GAME)[number];

export const core = () => import('../packages/core/src/index.ts');
export const tabletop = () => import('../packages/tabletop/src/index.ts');
export async function loadGame(name: GameName): Promise<Game> {
  return (await import(`../packages/games/${name}/src/index.ts`)).default as Game;
}

/** Runs the bgc CLI and resolves with its exit code and output. */
export function cli(args: string[], opts: { timeoutMs?: number; cwd?: string } = {}) {
  return new Promise<{ code: number | null; stdout: string; stderr: string; ms: number }>((done) => {
    const started = Date.now();
    const child = spawn(process.execPath, [pathJoin(root, 'packages/cli/src/main.ts'), ...args], { cwd: opts.cwd ?? root });
    let stdout = '';
    let stderr = '';
    child.stdout.on('data', (d) => (stdout += d));
    child.stderr.on('data', (d) => (stderr += d));
    const timer = setTimeout(() => child.kill(), opts.timeoutMs ?? 600_000);
    child.on('close', (code) => {
      clearTimeout(timer);
      done({ code, stdout, stderr, ms: Date.now() - started });
    });
  });
}

/** Last JSON line printed by a CLI run with --json. */
export function jsonOut(run: { stdout: string; stderr: string }) {
  const line = run.stdout.trim().split(/\r?\n/).filter(Boolean).at(-1);
  if (!line) throw new Error(`no CLI output; stderr: ${run.stderr.slice(0, 500)}`);
  return JSON.parse(line);
}

export interface Stack {
  apiUrl: string;
  shellUrl: string;
  sandboxUrl: string;
  dataDir: string;
  restart(): Promise<void>;
  stop(): Promise<void>;
}

let webBuilt = false;

export async function withStack<T>(
  fn: (stack: Stack) => Promise<T>,
  opts: { budget?: { maxRooms?: number; maxBundleBytes?: number }; analyticsStaleMs?: number; chatCheck?: { key: string; url?: string }; transcribe?: Transcriber; logLevel?: 'info'; paces?: object } = {},
): Promise<T> {
  // Build the shell from source once per test process, so a check never runs against a stale apps/web/dist.
  if (!webBuilt) {
    const web = spawnSync(process.execPath, [pathJoin(root, 'apps/web/build.ts'), '--test-hooks'], { encoding: 'utf8' });
    if (web.status !== 0) throw new Error(`apps/web build failed: ${web.stderr || web.stdout}`);
    webBuilt = true;
  }
  const { startStack } = await import('../packages/runtime/src/stack.ts');
  const dataDir = mkdtempSync(pathJoin(tmpdir(), 'bgc-check-'));
  const stack: Stack = await startStack({ dataDir, ...opts });
  try {
    return await fn(stack);
  } finally {
    await stack.stop();
    rmSync(dataDir, { recursive: true, force: true, maxRetries: 5 });
  }
}

export async function api<T = any>(stack: Stack, method: string, path: string, body?: unknown): Promise<{ status: number; body: T }> {
  const res = await fetch(`${stack.apiUrl}${path}`, {
    method,
    headers: body === undefined ? {} : { 'content-type': 'application/json' },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  const text = await res.text();
  let parsed: any = text;
  try {
    parsed = JSON.parse(text);
  } catch {}
  return { status: res.status, body: parsed };
}

/** Pushes a game directory with the CLI; returns { versionId, link, linkToken }. */
export async function push(stack: Stack, dir: string, extra: string[] = []) {
  const run = await cli(['push', dir, '--registry', stack.apiUrl, '--json', ...extra]);
  if (run.code !== 0) throw new Error(`push failed (${run.code}): ${run.stderr || run.stdout}`);
  return jsonOut(run) as { versionId: string; link: string; linkToken: string };
}

export async function createTable(stack: Stack, linkToken: string, seats: number, bots: number[] = [], extra: object = {}) {
  const res = await api(stack, 'POST', '/api/v1/tables', { linkToken, seats, bots, ...extra });
  if (res.status !== 200) throw new Error(`create table: ${res.status} ${JSON.stringify(res.body)}`);
  return res.body as { tableId: string; joinUrl: string };
}

export async function join(stack: Stack, tableId: string, nickname: string, testerId?: string) {
  const res = await api(stack, 'POST', `/api/v1/tables/${tableId}/join`, { nickname, testerId });
  if (res.status !== 200) throw new Error(`join: ${res.status} ${JSON.stringify(res.body)}`);
  return res.body as { seat: string; token: string };
}

/** A seat's WebSocket, with every raw frame kept for leak scans. With no token it watches. */
export class Seat {
  ws!: WebSocket;
  raw: string[] = [];
  messages: ServerMessage[] = [];
  private currentFrame: Frame | null = null;
  private waiters: { pred: (m: ServerMessage) => boolean; done: (m: ServerMessage) => void }[] = [];
  readonly stack: Stack;
  readonly tableId: string;
  readonly token: string;
  constructor(stack: Stack, tableId: string, token: string) {
    this.stack = stack;
    this.tableId = tableId;
    this.token = token;
  }

  connect(): Promise<Frame> {
    const url = `${this.stack.apiUrl.replace(/^http/, 'ws')}/api/v1/tables/${this.tableId}/ws${this.token ? `?token=${this.token}` : ''}`;
    this.ws = new WebSocket(url);
    this.ws.addEventListener('message', (e) => {
      const text = String(e.data);
      this.raw.push(text);
      let msg = JSON.parse(text) as ServerMessage;
      if (msg.t === 'frame') {
        if (msg.logFromSeq !== undefined && this.currentFrame && msg.logFromSeq === this.currentFrame.seq) {
          const merged: Frame = { ...msg.frame, log: [...this.currentFrame.log, ...msg.frame.log] };
          this.currentFrame = merged;
          msg = { ...msg, frame: merged };
        } else {
          this.currentFrame = msg.frame;
        }
      }
      this.messages.push(msg);
      for (const w of [...this.waiters]) if (w.pred(msg)) {
        this.waiters.splice(this.waiters.indexOf(w), 1);
        w.done(msg);
      }
    });
    return this.next((m) => m.t === 'frame').then((m) => (m as { frame: Frame }).frame);
  }

  next(pred: (m: ServerMessage) => boolean, timeoutMs = 10_000): Promise<ServerMessage> {
    const where = new Error(`timed out waiting on table ${this.tableId}`); // made here, so its stack names the waiting test line
    return new Promise((done, fail) => {
      const timer = setTimeout(() => fail(where), timeoutMs);
      this.waiters.push({ pred, done: (m) => (clearTimeout(timer), done(m)) });
    });
  }

  send(msg: ClientMessage) {
    this.ws.send(JSON.stringify(msg));
  }

  /** Resolves with a frame at or past `seq`, including one that already arrived. */
  async frameAtLeast(seq: number, timeoutMs = 10_000): Promise<Frame> {
    const have = this.latestFrame();
    if (have && have.seq >= seq) return have;
    return ((await this.next((m) => m.t === 'frame' && m.frame.seq >= seq, timeoutMs)) as { frame: Frame }).frame;
  }

  /** Resolves once this seat can move again after `seq`, or the match has ended. Bots' moves before that come one frame each,
   * with nothing to play. */
  async turnAfter(seq: number, timeoutMs = 10_000): Promise<Frame> {
    const ready = (f: Frame | undefined) => !!f && f.seq > seq && (f.legalMoves.length > 0 || !!f.outcome);
    const have = this.latestFrame();
    if (ready(have)) return have!;
    return ((await this.next((m) => m.t === 'frame' && ready(m.frame), timeoutMs)) as { frame: Frame }).frame;
  }

  latestFrame(): Frame | undefined {
    for (let i = this.messages.length - 1; i >= 0; i--) {
      const m = this.messages[i];
      if (m.t === 'frame') return m.frame;
    }
  }

  close() {
    this.ws?.close();
  }
}

/** `args` are extra browser switches, such as `--disable-webgl` to see a game's Compatibility renderer. */
export async function browser(args: string[] = []) {
  const { chromium } = await import('playwright-core');
  // Edge is the browser the MVP numbers were measured in (ADR 0005); fall back to Playwright's Chromium where Edge isn't installed.
  return chromium.launch({ channel: 'msedge', headless: true, args }).catch((e: Error) => {
    if (!/is not found/.test(e.message)) throw e;
    return chromium.launch({ headless: true, args });
  });
}

/**
 * Waits until the browser has drawn the page as it now stands. The game frame runs in its own process, and until the next picture is
 * out a click goes to whatever the last one showed there: the game, not the drawer that has just opened over it. Two animation frames
 * are not enough on a busy machine; a screenshot is.
 */
export const drawn = (page: Page) => page.screenshot({ clip: { x: 0, y: 0, width: 1, height: 1 } });

/** Opens the Table drawer from the top bar, ready to be clicked in. */
export async function openDrawer(page: Page) {
  await page.locator('button.drawer-toggle').click();
  await page.locator('#table-drawer[data-open="true"]').waitFor();
  await drawn(page);
}

/** What a seated page shows: the seq, whose turn, the banner and any refusal. A stalled browser row prints it. */
async function tableShows(page: Page) {
  return page.evaluate(() => {
    const view = document.querySelector('[data-testid=seat-view]');
    const text = (id: string) => document.querySelector(`[data-testid=${id}]`)?.textContent?.trim() ?? '(none)';
    return `seq ${view?.getAttribute('data-seq') ?? '(not shown)'}, your turn ${view?.getAttribute('data-your-turn')}, banner "${text('seated')}", message "${text('message')}"`;
  }).catch((err: Error) => `unreadable: ${err.message}`);
}

async function explained<T>(page: Page, what: string, wait: Promise<T>): Promise<T> {
  try {
    return await wait;
  } catch (e) {
    throw new Error(`${what}: ${(e as Error).message.split('\n')[0]}; the table showed ${await tableShows(page)}`);
  }
}

/** Waits until the seat view shows a seq from `min` to `max`. */
export const waitSeq = (page: Page, min: number, max = min) =>
  explained(page, `waiting for seq ${min}${max === min ? '' : ` to ${max}`}`, page.waitForFunction(([lo, hi]) => {
    const seq = Number(document.querySelector('[data-testid=seat-view]')?.getAttribute('data-seq') ?? NaN);
    return seq >= lo && seq <= hi;
  }, [min, max]));

/** Confirms the chosen move once the shell offers it. The click goes to the button itself, not to screen coordinates:
 * CI caught a confirm that never registered while the table still offered it (seq 9, "Your turn: confirm your move"),
 * and a pointer click can miss a button that the banner's new text has just moved. */
export async function confirmMove(page: Page) {
  const button = page.locator('[data-testid=confirm-move]:enabled');
  await explained(page, 'waiting for the confirm button', button.waitFor());
  await button.dispatchEvent('click');
}

/** Waits until the seat view offers this seat the turn. */
export const waitYourTurn = (page: Page) =>
  explained(page, 'waiting for your turn', page.locator('[data-testid=seat-view][data-your-turn=true]').waitFor());

/** Asks the page until it says yes. `waitForFunction` can't ask a question with an async answer: it takes the promise itself for a yes. */
export async function waitUntil<A>(page: Page, what: string, ask: (arg: A) => Promise<boolean>, arg: A) {
  for (const end = Date.now() + 30_000; !(await page.evaluate(ask as any, arg)); await page.waitForTimeout(100))
    if (Date.now() > end) throw new Error(`waited 30 s for ${what}`);
}

/** Waits until every file of the games on the device is there. */
export const waitKept = (page: Page) =>
  waitUntil(page, 'the whole game to be on the device', () => new Promise<boolean>((done) => {
    const open = indexedDB.open('bgc:local');
    open.onsuccess = () => {
      const all = open.result.transaction('games').objectStore('games').getAll();
      all.onsuccess = () => (open.result.close(), done(all.result.length > 0 && all.result.every((g) => g.complete)));
    };
  }), null);

export const median = (xs: number[]) => [...xs].sort((a, b) => a - b)[Math.floor(xs.length / 2)];
