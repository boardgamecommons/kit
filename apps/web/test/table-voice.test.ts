// Voice notes at a real table. No host offers them yet (boardgamecommons#178), so a stand-in between the page and the room does: it says
// so in the chat settings, takes what a page sends, and passes it on to everyone as the host will.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { chromium, firefox, webkit, type Browser, type BrowserContext, type Page, type WebSocketRoute } from 'playwright-core';
import { api, createTable, drawn, join, openDrawer, push, root, withStack, type Stack } from '../../../checks/lib.ts';

const shots = process.env.CAPTURE_SCREENSHOTS; // a folder to put pictures in
type Pair = [number, number];
interface Sent { token: string; note: { id: string; levels: number[]; screams: Pair[] }; file: Blob }

/** One table's voice host. */
class Host {
  sent: Sent[] = [];
  /** What it says to each recording, oldest first. With nothing left it takes them. */
  answers: ((s: Sent) => { status?: number; body: object })[] = [];
  /** Every request for a recording, with the seat's token. */
  asked: string[] = [];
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
        const id = new URL(req.url()).pathname.split('/').at(-1)!;
        this.asked.push(`${id} ${req.headers().authorization}`);
        const file = this.kept.get(id);
        return route.fulfill(file ? { status: 200, contentType: 'audio/wav', body: file } : { status: 404, body: '{}' });
      }
      const form = await new Response(new Uint8Array(req.postDataBuffer()!), { headers: { 'content-type': req.headers()['content-type'] } }).formData();
      const s: Sent = { token: String(form.get('token')), note: JSON.parse(String(form.get('note'))), file: form.get('file') as Blob };
      this.sent.push(s);
      const answer = this.answers.shift()?.(s) ?? { body: {} };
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

const game = (page: Page) => page.frameLocator('iframe[data-testid=game-frame], iframe').first();
const talkButton = (page: Page) => page.getByTestId('talk-button');
async function hold(page: Page, ms = 900) {
  const box = (await talkButton(page).boundingBox())!;
  await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
  await page.mouse.down();
  await page.locator('[data-testid=talk][data-phase=held]').waitFor();
  await page.waitForTimeout(ms);
  await page.mouse.up();
}

async function table(stack: Stack, linkToken: string) {
  const { tableId, joinUrl } = await createTable(stack, linkToken, 2);
  const ana = await join(stack, tableId, 'Ana'), ben = await join(stack, tableId, 'Ben');
  const host = new Host({ [ana.token]: ana.seat, [ben.token]: ben.seat });
  const open = async (b: Browser, who: 'Ana' | 'Ben', { voice = true, ...options }: { voice?: boolean } & Parameters<Browser['newContext']>[0] = {}): Promise<Page> => {
    const context: BrowserContext = await b.newContext({ viewport: { width: 1280, height: 800 }, ...options });
    const page = await context.newPage();
    page.setDefaultTimeout(15_000);
    await page.addInitScript(pretendMicrophone);
    await page.addInitScript(([id, seat]) => {
      if (origin !== 'null') localStorage.setItem('bgc:seats', JSON.stringify({ [id]: JSON.parse(seat) }));
    }, [tableId, JSON.stringify({ token: (who === 'Ana' ? ana : ben).token, nickname: who, game: 'hex' })]);
    if (voice) await host.stand(page);
    await page.goto(joinUrl);
    await game(page).locator('.stage').waitFor();
    return page;
  };
  return { tableId, joinUrl, ana, ben, host, open };
}
const launch = { chromium: () => chromium.launch({ args: ['--autoplay-policy=no-user-gesture-required'] }), firefox: () => firefox.launch(), webkit: () => webkit.launch() };

test('voice notes at a table', { timeout: 240_000 }, async (t) => {
  await withStack(async (stack) => {
    const { linkToken } = await push(stack, `${root}/packages/games/hex`);
    const b = await launch.chromium();
    try {
      await t.test('one player talks, and the other hears it from their figure and reads it', async () => {
        const { host, open, ana } = await table(stack, linkToken);
        const from = await open(b, 'Ana'), to = await open(b, 'Ben');
        await Promise.all([from, to].map((p) => talkButton(p).waitFor()));
        assert.equal(await from.evaluate(() => (window as any).asked), 0, 'nobody is asked for a microphone before they hold the button');
        // Keep what the game's own figures are told.
        await game(to).locator('.figure[data-seat] svg').first().waitFor();
        await game(to).locator('.figures').evaluate((el) => {
          const seen: string[] = ((window as any).talked = []);
          new MutationObserver((all) => all.forEach((m) => (m.target as Element).hasAttribute('data-talk') && seen.push((m.target as Element).closest('[data-seat]')!.getAttribute('data-seat')!))).observe(el, { subtree: true, attributeFilter: ['data-talk'] });
        });
        await to.mouse.click(5, 5); // a browser plays nothing before the first touch
        await hold(from);
        const arrival = to.getByTestId('voice-arrival');
        await arrival.waitFor();
        assert.match(await arrival.innerText(), /Ana[\s\S]*nice move/);
        await arrival.locator('[data-playing]').waitFor();
        if (shots) await to.screenshot({ path: `${shots}/voice-arrival-1280.png` });
        await arrival.waitFor({ state: 'detached' });
        assert.deepEqual([...new Set(await game(to).locator('.figures').evaluate(() => (window as any).talked))], [ana.seat], 'the sender’s figure talks, and no other');
        assert.equal(await game(to).locator('svg[data-talk]').count(), 0, 'and stops with the sound');
        assert.equal(await from.getByTestId('voice-arrival').count(), 0, 'nobody hears themselves back');
        assert.equal(host.sent.length, 1);
        assert.equal(host.sent[0].token, ana.token);
        assert.equal(host.sent[0].note.levels.length, 32);
        assert.match(host.asked[0], / Bearer \S+$/);

        await openDrawer(to);
        await to.getByTestId('tab-chat').click();
        const inChat = to.getByTestId('chat-message').getByTestId('voice-note');
        assert.match((await inChat.getByTestId('note-play').getAttribute('aria-label'))!, /^Play voice note from Ana, 1 seconds?$/);
        assert.equal((await inChat.getByTestId('note-words').innerText()).trim(), 'nice move');
        await to.getByTestId('chat-settings-toggle').click();
        await to.getByTestId('voice-words').click();
        assert.equal(await inChat.getByTestId('note-words').count(), 0);
        if (shots) { await drawn(to); await to.screenshot({ path: `${shots}/voice-chat-1280.png` }); }

        // Only when tapped: the note comes, and waits.
        await to.getByTestId('voice-play').click();
        const asked = host.asked.length;
        await hold(from);
        await arrival.waitFor();
        await to.waitForTimeout(500);
        assert.equal(host.asked.length, asked);
      });

      await t.test('a refused word is cut out, and a scream goes in at its own length', async () => {
        const { host, open } = await table(stack, linkToken);
        const page = await open(b, 'Ana');
        host.answers.push(() => ({ body: { cut: [[0.3, 0.6]] } }), () => ({ body: { cut: [[0.3, 0.6]] } }));
        await hold(page, 1200);
        await openDrawer(page);
        await page.getByTestId('tab-chat').click();
        await page.getByTestId('note-scream').waitFor();
        assert.equal(host.sent.length, 3, 'the recording, a cut the host could still hear, and a wider one');
        assert.equal(new Set(host.sent.map((s) => s.note.id)).size, 1);
        const [first, second, third] = host.sent.map((s) => s.note.screams);
        assert.deepEqual(first, []);
        assert.equal(second[0][0], 0.3);
        assert.ok(third[0][0] < 0.3);
        assert.equal((second[0][1] - second[0][0]).toFixed(3), (third[0][1] - third[0][0]).toFixed(3));
      });

      await t.test('a note that fails says so and can be sent again; one that is refused can’t', async () => {
        const { host, open } = await table(stack, linkToken);
        const page = await open(b, 'Ana');
        host.answers.push(() => ({ status: 503, body: { error: 'Try again soon.' } }));
        await hold(page);
        await page.getByTestId('talk-problem').waitFor();
        assert.match(await page.getByTestId('talk-problem').innerText(), /Try again soon\./);
        await page.getByTestId('talk-again').click();
        await page.getByTestId('talk-problem').waitFor({ state: 'detached' });
        assert.equal(host.sent[0].note.id, host.sent[1].note.id);
        host.answers.push(() => ({ status: 422, body: { error: 'That wasn’t sent.' } }));
        await hold(page);
        await page.getByTestId('talk-problem').waitFor();
        assert.equal(await page.getByTestId('talk-again').count(), 0);
        await page.evaluate(() => ((window as any).mic = 'blocked'));
        await talkButton(page).hover();
        await page.mouse.down(); // it never starts
        await page.getByText('The microphone is blocked. Allow it for this site, then hold again.').waitFor();
        await page.mouse.up();
        await openDrawer(page);
        await page.getByTestId('tab-chat').click();
        await page.getByTestId('chat-input').fill('Hello');
        await page.getByTestId('chat-send').click();
        await page.getByText('Hello', { exact: true }).waitFor();
      });

      await t.test('a player who is muted is neither shown nor heard', async () => {
        const { host, open } = await table(stack, linkToken);
        const from = await open(b, 'Ana'), to = await open(b, 'Ben');
        await to.mouse.click(5, 5);
        await hold(from);
        await to.getByTestId('voice-arrival').waitFor();
        await openDrawer(to);
        await to.getByTestId('tab-chat').click();
        await to.getByTestId('chat-person').first().click();
        await to.getByTestId('mute-player').click();
        await to.getByTestId('voice-arrival').waitFor({ state: 'detached' });
        assert.equal(await to.getByTestId('voice-note').count(), 0);
        const asked = host.asked.length;
        await hold(from);
        await from.getByTestId('talk-status').filter({ hasText: /^$/ }).waitFor({ state: 'attached' });
        await to.waitForTimeout(500);
        assert.equal(await to.getByTestId('voice-arrival').count(), 0);
        assert.equal(host.asked.length, asked);
      });

      await t.test('a player waiting for a character’s voice is never sent in their own', async () => {
        const { open } = await table(stack, linkToken);
        const page = await open(b, 'Ana');
        await talkButton(page).waitFor();
        await page.evaluate(() => localStorage.setItem('bgc:character-voice', '1'));
        await page.reload();
        await page.getByTestId('talk-voices').waitFor(); // this host has no voices to load
        assert.equal(await talkButton(page).isDisabled(), true);
        await page.getByTestId('talk-voices').getByRole('button').click();
        await page.getByTestId('character-voice').waitFor();
      });

      await t.test('no button for a watcher, or where the host offers no voice, and no code for it either', async () => {
        const { open, joinUrl, host } = await table(stack, linkToken);
        const asked: string[] = [];
        const page = await open(b, 'Ana', { voice: false });
        page.on('request', (r) => asked.push(r.url()));
        await page.reload();
        await game(page).locator('.stage').waitFor();
        await page.waitForTimeout(500);
        assert.equal(await page.getByTestId('talk-bar').count(), 0);
        assert.equal(asked.some((u) => u.endsWith('/voice-kit.js')), false);
        const watcher = await (await b.newContext()).newPage();
        await host.stand(watcher);
        await watcher.goto(`${joinUrl}?watch=1`);
        await game(watcher).locator('.stage').waitFor();
        await watcher.waitForTimeout(500);
        assert.equal(await watcher.getByTestId('talk-bar').count(), 0);
      });

      await t.test('the button fits every size, beside the turn’s own buttons, and a hold leaves the board alone', async () => {
        for (const [width, height] of [[390, 844], [844, 390], [1440, 900]]) {
          const { open, host, ben } = await table(stack, linkToken);
          const page = await open(b, 'Ana', { viewport: { width, height } });
          await talkButton(page).waitFor();
          const seq = await page.getByTestId('seat-view').getAttribute('data-seq');
          const button = (await talkButton(page).boundingBox())!, board = (await page.getByTestId('game-holder').boundingBox())!;
          assert.ok(button.x + button.width <= width && button.y + button.height <= height, `${width}: on the page, not at ${JSON.stringify(button)}`);
          assert.ok(button.y >= board.y + board.height - 1 || button.x >= board.x + board.width - 1, `${width}: clear of the board`);
          if (shots) await page.screenshot({ path: `${shots}/voice-${width}.png` });
          await page.mouse.move(button.x + 28, button.y + 28);
          await page.mouse.down();
          await page.locator('[data-testid=talk][data-phase=held]').waitFor();
          await page.waitForTimeout(500);
          if (shots) await page.screenshot({ path: `${shots}/voice-${width}-held.png` });
          assert.equal(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), true);
          // A note that comes in meanwhile stays clear of the bottom, where a player's own pieces are.
          host.say(ben.seat, `n${width}`, Buffer.from('no sound'), { seconds: 2, levels: [0.5, 1], words: ['your', 'turn'] }, 'your turn');
          const card = (await page.getByTestId('voice-arrival').boundingBox())!;
          assert.ok(card.x >= 0 && card.x + card.width <= width && card.y + card.height < height * 0.6, `${width}: the note is at ${JSON.stringify(card)}`);
          if (shots) await page.screenshot({ path: `${shots}/voice-${width}-both.png` });
          await page.mouse.move(button.x - 140, button.y + 28, { steps: 6 });
          await page.locator('[data-testid=talk][data-deleting]').waitFor();
          await page.mouse.up();
          await page.locator('[data-testid=talk][data-phase=idle]').waitFor();
          assert.equal(await page.getByTestId('seat-view').getAttribute('data-seq'), seq);
          await page.context().close();
        }
      });
    } finally {
      await b.close();
    }
  });
});

test('a game’s page can’t reach the microphone, even once the shell may', { timeout: 120_000 }, async () => {
  await withStack(async (stack) => {
    const { linkToken } = await push(stack, `${root}/packages/games/hex`);
    const b = await chromium.launch({ args: ['--use-fake-device-for-media-stream', '--use-fake-ui-for-media-stream'] });
    try {
      const { tableId, joinUrl } = await createTable(stack, linkToken, 2);
      const { token } = await join(stack, tableId, 'Ana');
      await join(stack, tableId, 'Ben');
      const context = await b.newContext({ permissions: ['microphone'] });
      const page = await context.newPage();
      await page.addInitScript(([id, seat]) => {
        if (origin !== 'null') localStorage.setItem('bgc:seats', JSON.stringify({ [id]: JSON.parse(seat) }));
      }, [tableId, JSON.stringify({ token, nickname: 'Ana', game: 'hex' })]);
      await page.goto(joinUrl);
      await game(page).locator('.stage').waitFor();
      const ask = async () => {
        if (!navigator.mediaDevices) return 'nothing to ask';
        return navigator.mediaDevices.getUserMedia({ audio: true }).then(() => 'opened', (e: Error) => e.name);
      };
      assert.equal(await page.evaluate(ask), 'opened');
      assert.notEqual(await game(page).locator('body').evaluate(ask), 'opened');
    } finally {
      await b.close();
    }
  });
});

for (const engine of ['firefox', 'webkit'] as const) {
  test(`${engine}: a note goes from one player to the other`, { timeout: 120_000 }, async () => {
    await withStack(async (stack) => {
      const { linkToken } = await push(stack, `${root}/packages/games/hex`);
      const b = await launch[engine]();
      try {
        const { open, host } = await table(stack, linkToken);
        const from = await open(b, 'Ana'), to = await open(b, 'Ben');
        await talkButton(from).waitFor();
        await hold(from);
        await to.getByTestId('voice-arrival').waitFor();
        assert.match(await to.getByTestId('voice-arrival').innerText(), /Ana[\s\S]*nice move/);
        assert.equal(host.sent.length, 1);
      } finally {
        await b.close();
      }
    });
  });
}
