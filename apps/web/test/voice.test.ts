// Character voices in three browser engines, with the real engine and tiny stand-ins for the three models (test/voice/), under the
// policies a site serves: nothing is fetched until the player asks, a changed file is refused, and a second visit needs no network.
import { after, before, test } from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { existsSync, mkdtempSync, readdirSync, readFileSync, rmSync } from 'node:fs';
import { createServer, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { build, type Plugin } from 'esbuild';
import { chromium, firefox, webkit, type Page } from 'playwright-core';
import { FIGURE_IDS } from '@boardgamecommons/core';
import { shellSecurityHeaders, voiceWorkerHeaders } from '@boardgamecommons/runtime/security';
import { withStack } from '../../../checks/lib.ts';
import type { Changer } from '../src/voice/changer.ts';
import FILES from '../src/voice/files.json' with { type: 'json' };
import type { noteFile, wavFile } from '../src/voice/note-file.ts';
import { istft } from '../src/voice/convert.ts';
import { voiceOf } from '../src/voice/voices.ts';

const src = join(import.meta.dirname, '../src/voice');
const engine = join(import.meta.dirname, '../../../node_modules/onnxruntime-web/dist/ort-wasm-simd-threaded.wasm');
const data: Record<string, Buffer> = { 'engine.wasm': readFileSync(engine) };
for (const name of ['content', 'dit', 'vocoder']) data[`${name}.onnx`] = readFileSync(join(import.meta.dirname, `voice/${name}.onnx`));

const sha = (b: Buffer) => createHash('sha256').update(b).digest('hex');
const files = Object.fromEntries(Object.entries(data).map(([name, b]) => [name, { bytes: b.length, sha256: sha(b) }]));
const standIns: Plugin = {
  name: 'stand-ins',
  setup: (b) => b.onLoad({ filter: /files\.json$/ }, () => ({ contents: JSON.stringify(files), loader: 'json' })),
};

declare global { interface Window { changer: Changer; noteFile: typeof noteFile; wavFile: typeof wavFile } }

let server: Server, url = '';
let asked: string[] = [];
/** What the server does with a voice file: as it is, gone, changed by a byte, or never finished. */
let mode: 'right' | 'gone' | 'wrong' | 'stuck' = 'right';

before(async () => {
  const bundle = async (entry: string | { contents: string; resolveDir: string }) =>
    (await build({ ...(typeof entry === 'string' ? { entryPoints: [entry] } : { stdin: { ...entry, loader: 'tsx' } }), bundle: true, jsx: 'automatic', define: { 'process.env.NODE_ENV': '"production"' }, format: 'esm', target: 'es2022', write: false, plugins: [standIns], logLevel: 'error' })).outputFiles[0].contents;
  const worker = await bundle(join(src, 'worker.ts'));
  const page = await bundle({ contents: `
    import { createRoot } from 'react-dom/client';
    import { createChanger } from './changer.ts';
    import { CharacterVoice } from './character-voice.tsx';
    import { noteFile, wavFile } from './note-file.ts';
    Object.assign(window, { changer: createChanger(), noteFile, wavFile });
    createRoot(document.getElementById('root')).render(<CharacterVoice changer={window.changer} figure="penny" />);`, resolveDir: src });
  server = createServer((req, res) => {
    const path = new URL(req.url!, 'http://x').pathname;
    const send = (type: string, body: string | Uint8Array, headers = shellSecurityHeaders()) => res.writeHead(200, { ...headers, 'content-type': type, 'content-length': Buffer.byteLength(body) }).end(body);
    if (path === '/') return void send('text/html', '<!doctype html><title>Voices</title><div id="root"></div><script type="module" src="/page.js"></script>');
    if (path === '/page.js') return void send('text/javascript', page);
    if (path !== '/favicon.ico') asked.push(path);
    if (path === '/voice/worker.js') return void send('text/javascript', worker, voiceWorkerHeaders());
    const file = data[path.replace('/voice/', '')];
    if (!file || mode === 'gone') return void res.writeHead(404).end();
    if (mode === 'stuck') return void res.writeHead(200, { 'content-length': file.length }).write(file.subarray(0, 100));
    const body = Buffer.from(file);
    if (mode === 'wrong') body[body.length - 1] ^= 1;
    send('application/octet-stream', body);
  });
  await new Promise<void>((done) => server.listen(0, '127.0.0.1', done));
  url = `http://localhost:${(server.address() as AddressInfo).port}/`;
});
after(() => { server.closeAllConnections(); server.close(); });

/** Starts it and waits for where it ends up. */
const start = (page: Page, download: boolean) =>
  page.evaluate((download) => new Promise<string>((done) => {
    const { changer } = window;
    const stop = changer.subscribe(() => {
      const { at } = changer.state();
      if (at === 'downloading' || at === 'opening') return;
      stop();
      done(at);
    });
    changer.start({ download });
  }), download);
const change = (page: Page, figure: string) =>
  page.evaluate(async (figure) => {
    const pcm = Float32Array.from({ length: 20_001 }, (_, i) => Math.sin(i / 9) * 0.3);
    const out = await window.changer.change(pcm, figure as 'penny');
    return { length: out.length, sum: out.reduce((n, x) => n + Math.abs(x), 0), finite: out.every(Number.isFinite) };
  }, figure);

for (const type of [chromium, firefox, webkit]) {
  test(`${type.name()}: a voice is changed on the device, and only once the player has asked for it`, { timeout: 120_000, skip: type !== chromium && !process.env.CI && !existsSync(type.executablePath()) && `${type.name()} is not installed: npx playwright-core install ${type.name()}` }, async (t) => {
    // A profile on disk: WebKit forgets what a private window kept as soon as the page goes.
    const profile = mkdtempSync(join(tmpdir(), 'bgc-voice-'));
    const context = await type.launchPersistentContext(profile);
    try {
      const page = await context.newPage();
      const outside: string[] = [];
      context.on('request', (r) => { if (!r.url().startsWith(url) && !r.url().startsWith('data:') && !r.url().startsWith('blob:')) outside.push(r.url()); });
      asked = [];
      mode = 'right';
      await page.goto(url);
      await page.waitForFunction(() => 'changer' in window);
      assert.deepEqual(asked, [], 'opening the page asks for nothing');
      await assert.rejects(change(page, 'penny'), /not ready/);
      assert.equal(await start(page, false), 'missing');
      assert.deepEqual(asked, ['/voice/worker.js'], 'files that are not kept are not fetched without a yes');

      mode = 'gone';
      assert.equal(await start(page, true), 'failed');
      mode = 'wrong';
      assert.equal(await start(page, true), 'failed', 'a file that is not the one listed is refused');
      mode = 'stuck';
      await page.evaluate(() => window.changer.start({ download: true }));
      await page.waitForFunction(() => { const s = window.changer.state(); return s.at === 'downloading' && s.share > 0; });
      await page.evaluate(() => window.changer.stop());
      assert.equal(await page.evaluate(() => window.changer.state().at), 'off');

      mode = 'right';
      assert.equal(await start(page, true), 'ready');
      const penny = await change(page, 'penny');
      const vigil = await change(page, 'vigil');
      assert.equal(penny.length, 20_001, 'as long as it went in');
      assert.ok(penny.finite && penny.sum > 0);
      assert.notEqual(penny.sum, vigil.sum, 'each figure has its own voice');

      // A note sent as a file is the sound that went in, at the same length, whichever kind of file the browser can make.
      const files = await page.evaluate(async () => {
        const pcm = Float32Array.from({ length: 40_123 }, (_, i) => Math.sin(i / 9) * 0.4 * (i > 16_000 && i < 24_000 ? 0 : 1));
        const rms = (d: Float32Array, a: number, b: number) => Math.sqrt(d.subarray(a, b).reduce((n, x) => n + x * x, 0) / (b - a));
        const made = [await window.noteFile(pcm), window.wavFile(pcm)];
        return Promise.all(made.map(async (blob) => {
          const d = (await new OfflineAudioContext(1, 16_000, 16_000).decodeAudioData(await blob.arrayBuffer())).getChannelData(0);
          return { type: blob.type, bytes: blob.size, length: d.length, loud: rms(d, 2_000, 14_000), quiet: rms(d, 17_500, 22_500), again: rms(d, 26_000, 38_000) };
        }));
      });
      for (const f of files) {
        assert.ok(Math.abs(f.length - 40_123) < 400, JSON.stringify(f));
        assert.ok(f.quiet < 0.01 && Math.abs(f.loud - 0.283) < 0.05 && Math.abs(f.again - 0.283) < 0.05, JSON.stringify(f));
      }
      t.diagnostic(`${files[0].type}, ${files[0].bytes} bytes for 2.5 seconds`);

      mode = 'gone';
      asked = [];
      await page.reload();
      await page.waitForFunction(() => 'changer' in window);
      assert.equal(await start(page, false), 'ready', 'the next visit uses what was kept');
      assert.ok((await change(page, 'ante')).finite);
      assert.deepEqual(asked.filter((p) => p !== '/voice/worker.js'), []);
      assert.deepEqual(outside, [], 'nothing goes to another address');

      // The switch in settings: off until asked, on for the next visit, and a way back when the browser has cleared the files.
      const setting = (at: string) => page.waitForSelector(`[data-testid="character-voice"][data-state="${at}"]`);
      await page.evaluate(() => window.changer.stop());
      mode = 'right';
      await setting('off');
      await page.getByTestId('character-voice-switch').click();
      await setting('ready');
      await page.getByText('Hear yourself').waitFor();
      await page.reload();
      await setting('ready');
      await page.evaluate(() => caches.delete('bgc-voice'));
      asked = [];
      await page.reload();
      await setting('missing');
      assert.deepEqual(asked, ['/voice/worker.js'], 'cleared files are not fetched again without a yes');
      await page.getByTestId('character-voice-retry').click();
      await setting('ready');
      await page.getByTestId('character-voice-switch').click();
      await setting('off');
      assert.deepEqual(outside, []);

      const compiles = await page.evaluate(() => WebAssembly.compile(Uint8Array.of(0, 97, 115, 109, 1, 0, 0, 0)).then(() => true, () => false));
      assert.equal(compiles, false, "the page itself still can't compile");
    } finally {
      await context.close();
      rmSync(profile, { recursive: true, force: true, maxRetries: 5 });
    }
  });
}

test('every figure has a voice of its own', () => {
  const seen = new Set(FIGURE_IDS.map((id) => {
    const v = voiceOf(id);
    assert.equal(v.length, 256);
    assert.ok(v.every(Number.isFinite));
    return v.join();
  }));
  assert.equal(seen.size, FIGURE_IDS.length);
});

test('every figure has two short screams of its own', () => {
  const dir = join(import.meta.dirname, '../voice/screams');
  assert.deepEqual(readdirSync(dir).sort(), FIGURE_IDS.flatMap((id) => [`${id}-1.mp3`, `${id}-2.mp3`]).sort());
  const all = readdirSync(dir).map((f) => readFileSync(join(dir, f)));
  assert.equal(new Set(all.map(sha)).size, all.length);
  for (const b of all) assert.ok(b.length > 4_000 && b.length < 12_000, 'about half a second to a second and a half');
});

test('the engine a site serves is the one the worker is built with', () => {
  assert.equal(sha(data['engine.wasm']), FILES['engine.wasm'].sha256);
  assert.ok(FILES['engine.wasm'].from.includes(`@${JSON.parse(readFileSync(join(engine, '../../package.json'), 'utf8')).version}/`));
});

test('a steady tone comes back out of its own spectrum', () => {
  // A 500 Hz tone, 20 turns in a frame of 640, seen through a Hann window. It turns 5 whole times between frames, so each frame is alike.
  const T = 12, re = new Float32Array(321 * T), im = new Float32Array(321 * T);
  for (let t = 0; t < T; t++) for (const [k, w] of [[19, -80], [20, 160], [21, -80]] as const) re[k * T + t] = w;
  const y = istft(re, im, T);
  assert.equal(y.length, (T - 1) * 160);
  for (let i = 320; i < 1200; i++) assert.ok(Math.abs(y[i] - Math.cos(2 * Math.PI * (i + 320) * 20 / 640)) < 1e-3, `sample ${i}: ${y[i]}`);
});

test('only the voice worker may compile', () =>
  withStack(async (stack) => {
    const csp = async (at: string) => (await fetch(at)).headers.get('content-security-policy') ?? '';
    assert.match(await csp(`${stack.apiUrl}/voice/worker.js`), /wasm-unsafe-eval/);
    for (const path of ['/', '/queue', '/app.js', '/voice/none.js']) assert.doesNotMatch(await csp(stack.apiUrl + path), /unsafe-eval/, path);
  }));
