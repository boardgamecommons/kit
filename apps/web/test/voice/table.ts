// A table whose host offers voice. No host does yet (boardgamecommons#178), so a stand-in between the page and the room does: it says so in
// the chat settings, takes what a page sends, and passes it on to everyone as the host will.
import type { Browser, BrowserContext, Page, WebSocketRoute } from 'playwright-core';
import { createTable, join, type Stack } from '../../../../checks/lib.ts';

export type Pair = [number, number];
export interface Sent { token: string; note: { id: string; levels: number[]; screams: Pair[] }; file: Blob }

type Answer = { status?: number; body: object };
/** One table's voice host. */
export class Host {
  sent: Sent[] = [];
  /** What it says to each recording, oldest first. With nothing left it takes them. */
  answers: ((s: Sent) => Answer | Promise<Answer>)[] = [];
  /** Every request for a recording, with the seat's token. */
  asked: string[] = [];
  paths: string[] = [];
  /** What the pages told the room. */
  told: any[] = [];
  private rooms = new Set<WebSocketRoute>();
  private kept = new Map<string, Buffer>();
  readonly seats: Record<string, string>;
  constructor(seats: Record<string, string>) { this.seats = seats; }

  tell(message: object) {
    for (const ws of this.rooms) ws.send(JSON.stringify(message));
  }
  say(seat: string, id: string, file: Buffer, voice: object, text: string) {
    this.kept.set(id, file);
    this.tell({ t: 'chat', message: { id, seat, text, ts: Date.now(), voice } });
  }
  async stand(page: Page) {
    await page.routeWebSocket(/\/ws/, (ws) => {
      const room = ws.connectToServer();
      let told = false;
      ws.onMessage((m) => {
        this.told.push(JSON.parse(String(m)));
        room.send(m);
      });
      room.onMessage((m) => {
        ws.send(m);
        if (told) return;
        told = true;
        this.rooms.add(ws);
        ws.send(JSON.stringify({ t: 'chat-settings', settings: { filter: true, filterLocked: false, reactionsOnly: false, voice: true } }));
      });
    });
    await page.route(/\/api\/v1\/tables\/[^/]+\/voice/, async (route) => {
      const req = route.request();
      if (req.method() === 'GET') {
        const { pathname } = new URL(req.url()), id = decodeURIComponent(pathname.split('/').at(-1)!);
        this.paths.push(pathname);
        this.asked.push(`${id} ${req.headers().authorization}`);
        const file = this.kept.get(id);
        return route.fulfill(file ? { status: 200, contentType: 'audio/wav', body: file } : { status: 404, body: '{}' });
      }
      const form = await new Response(new Uint8Array(req.postDataBuffer()!), { headers: { 'content-type': req.headers()['content-type'] } }).formData();
      const s: Sent = { token: (req.headers().authorization ?? '').replace('Bearer ', ''), note: JSON.parse(String(form.get('note'))), file: form.get('file') as Blob };
      this.sent.push(s);
      const answer = (await this.answers.shift()?.(s)) ?? { body: {} };
      await route.fulfill({ status: answer.status ?? 200, json: answer.body });
      if ((answer.status ?? 200) === 200 && !('cut' in answer.body)) {
        const { id, levels, screams } = s.note;
        this.say(this.seats[s.token], id, Buffer.from(await s.file.arrayBuffer()), { seconds: 1.4, levels, screams, words: screams.length ? ['you', null, 'champion'] : ['nice', 'move'] }, 'nice move');
      }
    });
  }
}

/** A tone for a voice. Firefox and WebKit run no live sound without a sound card, so there the recorder is a stand-in too. */
function pretendMicrophone() {
  if (origin === 'null') return; // a game's page keeps the browser's own
  const w = window as unknown as { mic: 'yes' | 'blocked' | 'none'; asked: number };
  Object.assign(w, { mic: 'yes', asked: 0 });
  Permissions.prototype.query = (async () => ({ state: 'granted' })) as never;
  MediaDevices.prototype.getUserMedia = async () => {
    w.asked++;
    if (w.mic !== 'yes') throw new DOMException('no', w.mic === 'blocked' ? 'NotAllowedError' : 'NotFoundError');
    const ctx = new AudioContext(), out = ctx.createMediaStreamDestination(), tone = ctx.createOscillator();
    tone.frequency.value = 300;
    tone.connect(out);
    tone.start();
    return out.stream;
  };
  if (navigator.userAgent.includes('Chrome')) return;
  const wav = (n: number) => {
    const v = new DataView(new ArrayBuffer(44 + n * 2));
    const text = (at: number, s: string) => [...s].forEach((c, i) => v.setUint8(at + i, c.charCodeAt(0)));
    text(0, 'RIFF'); v.setUint32(4, 36 + n * 2, true); text(8, 'WAVEfmt '); v.setUint32(16, 16, true); v.setUint16(20, 1, true); v.setUint16(22, 1, true);
    v.setUint32(24, 16000, true); v.setUint32(28, 32000, true); v.setUint16(32, 2, true); v.setUint16(34, 16, true); text(36, 'data'); v.setUint32(40, n * 2, true);
    for (let i = 0; i < n; i++) v.setInt16(44 + i * 2, Math.sin(i / 9) * 9000, true);
    return new Blob([v.buffer], { type: 'audio/wav' });
  };
  (window as { MediaRecorder: unknown }).MediaRecorder = class {
    static isTypeSupported() { return true; }
    mimeType = 'audio/wav'; state = 'inactive'; from = 0;
    onstart?: () => void; onstop?: () => void; ondataavailable?: ((e: { data: Blob }) => void) | null;
    start() { this.state = 'recording'; this.from = performance.now(); setTimeout(() => this.onstart?.()); }
    stop() {
      this.state = 'inactive';
      setTimeout(() => { this.ondataavailable?.({ data: wav(Math.round((performance.now() - this.from) * 16)) }); this.onstop?.(); });
    }
  };
}

export const game = (page: Page) => page.frameLocator('iframe[data-testid=game-frame], iframe').first();
export const talkButton = (page: Page) => page.getByTestId('talk-button');
export async function hold(page: Page, ms = 900) {
  const box = (await talkButton(page).boundingBox())!;
  await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
  await page.mouse.down();
  await page.locator('[data-testid=talk][data-phase=held]').waitFor();
  await page.waitForTimeout(ms);
  await page.mouse.up();
}

/** Ana and Ben sit first; anyone else at a bigger table only fills it. */
export async function table(stack: Stack, linkToken: string, seats = 2) {
  const { tableId, joinUrl } = await createTable(stack, linkToken, seats);
  const ana = await join(stack, tableId, 'Ana', 'ana-browser'), ben = await join(stack, tableId, 'Ben');
  for (let n = 2; n < seats; n++) await join(stack, tableId, `Guest ${n}`);
  const host = new Host({ [ana.token]: ana.seat, [ben.token]: ben.seat });
  const open = async (b: Browser, who: 'Ana' | 'Ben', { voice = true, before, ...options }: { voice?: boolean; before?: (page: Page) => Promise<unknown> } & Parameters<Browser['newContext']>[0] = {}): Promise<Page> => {
    const context: BrowserContext = await b.newContext({ viewport: { width: 1280, height: 800 }, ...options });
    const page = await context.newPage();
    page.setDefaultTimeout(15_000);
    await page.addInitScript(pretendMicrophone);
    await page.addInitScript(([id, seat]) => {
      if (origin !== 'null') localStorage.setItem('bgc:seats', JSON.stringify({ [id]: JSON.parse(seat) }));
    }, [tableId, JSON.stringify({ token: (who === 'Ana' ? ana : ben).token, nickname: who, game: 'hex' })]);
    if (voice) await host.stand(page);
    await before?.(page);
    await page.goto(joinUrl);
    await page.getByTestId('seat-view').and(page.locator('[data-seq]')).waitFor();
    return page;
  };
  return { tableId, joinUrl, ana, ben, host, open };
}
