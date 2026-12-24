// Hold to talk in three browser engines with a pretend microphone: what each gesture sends or throws away, by pointer and keyboard.
// Firefox and WebKit run no live sound on a machine without a sound card, such as CI's, so there the recorder is a stand-in too.
import { after, before, test } from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, readFileSync } from 'node:fs';
import { createServer, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { join } from 'node:path';
import { build } from 'esbuild';
import { chromium, firefox, webkit, type Browser, type Page } from 'playwright-core';
import { TOKENS_CSS } from '@boardgamecommons/core';

const src = join(import.meta.dirname, '../src');
/** What the page heard back, newest last. */
type Said = { note?: { seconds: number; bytes: number }; problem?: string };
declare global { interface Window { said: Said[]; asked: number; mic: 'yes' | 'blocked' | 'quiet'; allowed: boolean; tracks: MediaStreamTrack[]; skip: number } }

let server: Server, url = '';
before(async () => {
  const page = (await build({
    stdin: {
      resolveDir: src, loader: 'tsx',
      contents: `
        import { createRoot } from 'react-dom/client';
        import { HoldToTalk } from './voice/hold.tsx';
        import { wavFile } from './voice/note-file.ts';
        Object.assign(window, { said: [], asked: 0, mic: 'yes', allowed: true, tracks: [], skip: 0 });
        const time = performance.now.bind(performance);
        performance.now = () => time() + window.skip; // to reach the end of a long note
        // On the prototypes: an engine may throw away what is hung on navigator's own objects.
        Permissions.prototype.query = async () => ({ state: window.allowed ? 'granted' : 'prompt' });
        MediaDevices.prototype.getUserMedia = async () => {
          window.asked++;
          if (!window.allowed) await new Promise((done) => setTimeout(done, 700)); // the player reads the question
          if (window.mic === 'blocked') throw new DOMException('no', 'NotAllowedError');
          const ctx = new AudioContext(), out = ctx.createMediaStreamDestination();
          const tone = ctx.createOscillator(), loud = ctx.createGain();
          loud.gain.value = window.mic === 'yes' ? 1 : 0;
          tone.frequency.value = 300;
          tone.connect(loud).connect(out);
          tone.start();
          window.tracks.push(...out.stream.getTracks());
          return out.stream;
        };
        if (!navigator.userAgent.includes('Chrome')) window.MediaRecorder = class {
          static isTypeSupported() { return true; }
          mimeType = 'audio/wav'; state = 'inactive';
          start() { this.state = 'recording'; this.from = performance.now(); setTimeout(() => this.onstart()); }
          stop() {
            this.state = 'inactive';
            const loud = window.mic === 'yes' ? 0.3 : 0;
            const pcm = Float32Array.from({ length: (performance.now() - this.from) * 16 }, (_, i) => Math.sin(i / 9) * loud);
            setTimeout(() => { this.ondataavailable?.({ data: wavFile(pcm) }); this.onstop?.(); });
          }
        };
        createRoot(document.getElementById('root')).render(<div style={{ position: 'fixed', inset: 'auto 12px 12px' }}>
          <HoldToTalk onNote={(n) => window.said.push({ note: { seconds: n.seconds, bytes: n.file.size } })} onProblem={(problem) => window.said.push({ problem })} />
        </div>);`,
    },
    bundle: true, format: 'esm', jsx: 'automatic', target: 'es2022', write: false, define: { 'process.env.NODE_ENV': '"production"' }, logLevel: 'error',
  })).outputFiles[0].contents;
  const css = TOKENS_CSS + readFileSync(join(src, 'app.css'), 'utf8');
  server = createServer((req, res) => {
    const [type, body] = req.url === '/page.js' ? ['text/javascript', page] : req.url === '/app.css' ? ['text/css', css]
      : ['text/html', '<!doctype html><title>Talk</title><meta name="viewport" content="width=device-width"><link rel="stylesheet" href="/app.css"><div id="root"></div><script type="module" src="/page.js"></script>'];
    res.writeHead(200, { 'content-type': type as string }).end(body);
  });
  await new Promise<void>((done) => server.listen(0, '127.0.0.1', done));
  url = `http://localhost:${(server.address() as AddressInfo).port}/`;
});
after(() => { server.closeAllConnections(); server.close(); });

const phase = (page: Page, want: string) => page.waitForSelector(`[data-testid="talk"][data-phase="${want}"]`);
const heard = (page: Page, n: number) => page.waitForFunction((n) => window.said.length >= n, n).then(() => page.evaluate(() => window.said));
const live = (page: Page) => page.evaluate(() => window.tracks.filter((t) => t.readyState === 'live' && t.enabled).length);

for (const type of [chromium, firefox, webkit])
  for (const [width, height] of [[390, 844], [844, 390], [1440, 900]] as const)
    test(`${type.name()} at ${width}: every way to record, send and delete`, { timeout: 90_000, skip: type !== chromium && !process.env.CI && !existsSync(type.executablePath()) && `${type.name()} is not installed: npx playwright-core install ${type.name()}` }, async () => {
      const b: Browser = await type.launch(type === chromium ? { args: ['--autoplay-policy=no-user-gesture-required'] } : {});
      try {
        const page = await (await b.newContext({ viewport: { width, height } })).newPage();
        page.setDefaultTimeout(10_000);
        const errors: string[] = [];
        page.on('pageerror', (e) => errors.push(e.message));
        await page.goto(url);
        const button = page.getByTestId('talk-button');
        await button.waitFor();
        assert.equal(await page.evaluate(() => window.asked), 0, 'the microphone waits for a hold');
        const box = (await button.boundingBox())!;
        const x = box.x + box.width / 2, y = box.y + box.height / 2;
        const hold = async (ms = 700) => {
          await page.mouse.move(x, y);
          await page.mouse.down();
          await phase(page, 'held');
          await page.waitForTimeout(ms);
        };

        await hold();
        await page.mouse.up();
        let said = await heard(page, 1);
        assert.ok(said[0].note && said[0].note.seconds > 0.5 && said[0].note.bytes > 500, JSON.stringify(said));
        await phase(page, 'idle');

        // Slid left and let go: deleted. Slid back first: sent.
        await hold();
        await page.mouse.move(x - 130, y, { steps: 4 });
        await page.waitForSelector('[data-testid="talk"][data-deleting]');
        await page.mouse.up();
        await phase(page, 'idle');
        await hold();
        await page.mouse.move(x - 130, y, { steps: 4 });
        await page.mouse.move(x, y, { steps: 4 });
        await page.mouse.up();
        said = await heard(page, 2);
        assert.equal(said.length, 2, 'the deleted one was never sent');

        // Slid up: no finger needed. The keyboard is on Send.
        await hold(300);
        await page.mouse.move(x, y - 90, { steps: 4 });
        await phase(page, 'free');
        await page.mouse.up();
        await page.waitForTimeout(400);
        assert.equal(await page.evaluate(() => document.activeElement?.getAttribute('data-testid')), 'talk-send');
        await page.getByTestId('talk-send').click();
        said = await heard(page, 3);
        assert.ok(said[2].note);

        // A tap records hands-free too.
        await page.mouse.move(x, y);
        await page.mouse.down();
        await page.mouse.up();
        await phase(page, 'free');
        await page.getByTestId('talk-delete').click();
        await phase(page, 'idle');

        // Space held, Enter then Enter, and Escape.
        await button.focus();
        await page.keyboard.down('Space');
        await phase(page, 'held');
        await page.waitForTimeout(600);
        await page.keyboard.up('Space');
        said = await heard(page, 4);
        await button.focus();
        await page.keyboard.press('Enter');
        await phase(page, 'free');
        await page.waitForTimeout(500);
        await page.keyboard.press('Enter');
        said = await heard(page, 5);
        assert.ok(said[3].note && said[4].note);
        await phase(page, 'idle');
        assert.equal(await page.evaluate(() => document.activeElement?.getAttribute('data-testid')), 'talk-button', 'the keyboard comes back');
        await page.keyboard.press('Enter');
        await phase(page, 'free');
        await page.keyboard.press('Escape');
        await phase(page, 'idle');

        // Hiding the page ends it and sends nothing.
        await hold(300);
        await page.evaluate(() => { Object.defineProperty(document, 'hidden', { value: true, configurable: true }); document.dispatchEvent(new Event('visibilitychange')); });
        await phase(page, 'idle');
        await page.mouse.up();
        await page.evaluate(() => Object.defineProperty(document, 'hidden', { value: false, configurable: true }));
        assert.equal(await live(page), 0, 'the microphone is let go');

        // The first time, the player's finger goes to the browser's question: that is no tap.
        await page.evaluate(() => { window.allowed = false; });
        await page.mouse.down();
        await page.mouse.up();
        said = await heard(page, 6);
        assert.match(said[5].problem ?? '', /Microphone ready/);
        await page.evaluate(() => { window.allowed = true; window.mic = 'quiet'; });
        await page.evaluate(() => { Object.defineProperty(document, 'hidden', { value: true, configurable: true }); document.dispatchEvent(new Event('visibilitychange')); Object.defineProperty(document, 'hidden', { value: false, configurable: true }); });
        await hold();
        await page.mouse.up();
        said = await heard(page, 7);
        assert.match(said[6].problem ?? '', /Nothing was heard/);
        await page.evaluate(() => { window.mic = 'blocked'; Object.defineProperty(document, 'hidden', { value: true, configurable: true }); document.dispatchEvent(new Event('visibilitychange')); Object.defineProperty(document, 'hidden', { value: false, configurable: true }); });
        await page.mouse.down();
        said = await heard(page, 8);
        await page.mouse.up();
        assert.match(said[7].problem ?? '', /blocked/);
        await phase(page, 'idle');
        assert.equal(said.length, 8, JSON.stringify(said));
        assert.deepEqual(errors, []);
      } finally {
        await b.close();
      }
    });

for (const type of [chromium, firefox, webkit])
  test(`${type.name()}: nothing goes out that the player didn’t send, and no microphone is left open`, { timeout: 60_000, skip: type !== chromium && !process.env.CI && !existsSync(type.executablePath()) && `${type.name()} is not installed` }, async () => {
    const b: Browser = await type.launch(type === chromium ? { args: ['--autoplay-policy=no-user-gesture-required'] } : {});
    try {
      const page = await (await b.newContext({ viewport: { width: 390, height: 844 } })).newPage();
      page.setDefaultTimeout(10_000);
      await page.goto(url);
      const button = page.getByTestId('talk-button');
      const box = (await button.boundingBox())!;
      const press = async () => {
        await page.mouse.move(box.x + 28, box.y + 28);
        await page.mouse.down();
      };
      const nothing = async (why: string) => {
        await phase(page, 'idle');
        await page.waitForTimeout(400);
        assert.deepEqual(await page.evaluate(() => window.said), [], why);
      };

      // Space held, then another window takes the keyboard: it never comes up here.
      await button.focus();
      await page.keyboard.down('Space');
      await phase(page, 'held');
      await page.evaluate(() => window.dispatchEvent(new Event('blur')));
      await nothing('another window');
      await page.keyboard.up('Space');
      await nothing('the key came up later');

      await press();
      await phase(page, 'held');
      await page.evaluate(() => window.dispatchEvent(new PageTransitionEvent('pagehide')));
      await nothing('the page went');
      await page.mouse.up();
      assert.equal(await live(page), 0);

      // Hands-free, a game's page may take the keyboard; another window may not.
      await button.focus();
      await page.keyboard.press('Enter');
      await phase(page, 'free');
      await page.evaluate(() => window.dispatchEvent(new Event('blur')));
      await page.waitForTimeout(100);
      await phase(page, 'free');
      await page.evaluate(() => { document.hasFocus = () => false; window.dispatchEvent(new Event('blur')); });
      await nothing('another window, hands-free');
      await page.evaluate(() => { delete (document as { hasFocus?: unknown }).hasFocus; });

      // Thirty seconds: it stops, with the microphone closed, and waits to be sent or deleted.
      await press();
      await phase(page, 'held');
      await page.waitForTimeout(500);
      await page.evaluate(() => (window.skip += 30_000));
      await phase(page, 'free');
      await page.mouse.up();
      await page.waitForTimeout(500);
      assert.deepEqual(await page.evaluate(() => window.said), [], 'full, and not sent');
      assert.equal(await live(page), 0, 'full, and not listening');
      await page.getByTestId('talk-send').click();
      assert.ok((await heard(page, 1))[0].note, 'then sent by the player');
      await phase(page, 'idle');
      await page.evaluate(() => (window.said.length = 0));

      // The microphone is pulled out.
      await press();
      await phase(page, 'held');
      await page.evaluate(() => window.tracks.at(-1)!.stop());
      assert.deepEqual((await heard(page, 1)).map((s) => s.problem), ['The microphone stopped. Nothing was sent.']);
      await page.mouse.up();
      await page.evaluate(() => (window.said.length = 0));

      // A hold straight after another waits for the first to finish, and is then as good as any.
      await press();
      await phase(page, 'held');
      await page.waitForTimeout(400);
      await page.mouse.up();
      await page.mouse.down();
      await page.mouse.up();
      await heard(page, 1);
      await phase(page, 'idle');
      await press();
      await phase(page, 'held');
      await page.waitForTimeout(400);
      await page.mouse.up();
      assert.equal((await heard(page, 2)).filter((s) => s.note).length, 2);

      // Let go while the browser asks, then hold again: one question, one microphone, closed at the end.
      await page.evaluate(() => { window.dispatchEvent(new PageTransitionEvent('pagehide')); window.said.length = 0; window.asked = 0; window.tracks.length = 0; window.allowed = false; });
      await button.focus();
      await page.keyboard.press('Enter');
      await phase(page, 'arming');
      await page.keyboard.press('Escape');
      await phase(page, 'idle');
      await page.keyboard.press('Enter');
      await phase(page, 'free');
      assert.equal(await page.evaluate(() => window.asked), 1);
      await page.waitForTimeout(500);
      await page.getByTestId('talk-send').click();
      assert.ok((await heard(page, 1))[0].note);
      assert.equal(await live(page), 0);
    } finally {
      await b.close();
    }
  });
