// A voice note in the chat: it plays, one at a time, the sender's figure hears its loudness, and a refused word is only ever a scream.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { createServer } from 'node:http';
import type { AddressInfo } from 'node:net';
import { join } from 'node:path';
import { build } from 'esbuild';
import { chromium } from 'playwright-core';
import { TOKENS_CSS } from '@boardgamecommons/core';
import type { Talking } from '../src/voice/note.tsx';

declare global { interface Window { talk: Record<string, (Talking | null)[]>; problems: string[] } }

test('a note plays and stops, screams on time, and says nothing of the word it hides', { timeout: 60_000 }, async () => {
  const src = join(import.meta.dirname, '../src');
  const js = (await build({
    stdin: {
      resolveDir: src, loader: 'tsx',
      contents: `
        import { createRoot } from 'react-dom/client';
        import { VoiceNote } from './voice/note.tsx';
        import { wavFile } from './voice/note-file.ts';
        Object.assign(window, { talk: { a: [], b: [] }, problems: [] });
        const tone = (n) => wavFile(Float32Array.from({ length: n }, (_, i) => Math.sin(i / 9) * 0.3));
        const levels = Array.from({ length: 32 }, (_, i) => (i % 8) / 8);
        const notes = [
          { id: 'a', seconds: 2, levels, words: ['You', null, 'that', 'was', 'my', 'queen.'], screams: [[0.4, 0.9]], file: tone(32000) },
          { id: 'b', seconds: 2, levels, words: ['Good', 'game.'], file: tone(32000) },
          { id: 'c', seconds: 2, levels, words: [], file: new Blob(['no sound']) },
        ];
        createRoot(document.getElementById('root')).render(notes.map(({ file, ...note }) => <VoiceNote key={note.id} note={note} from="Priya" load={async () => file} onTalking={(t) => window.talk[note.id]?.push(t)} onProblem={(p) => window.problems.push(p)} />));`,
    },
    bundle: true, format: 'esm', jsx: 'automatic', target: 'es2022', write: false, define: { 'process.env.NODE_ENV': '"production"' }, logLevel: 'error',
  })).outputFiles[0].contents;
  const css = TOKENS_CSS + readFileSync(join(src, 'app.css'), 'utf8');
  const server = createServer((req, res) => {
    const [type, body] = req.url === '/page.js' ? ['text/javascript', js] : req.url === '/app.css' ? ['text/css', css]
      : ['text/html', '<!doctype html><meta name="viewport" content="width=device-width"><link rel="stylesheet" href="/app.css"><div id="root" style="width:320px"></div><script type="module" src="/page.js"></script>'];
    res.writeHead(200, { 'content-type': type as string }).end(body);
  });
  await new Promise<void>((done) => server.listen(0, '127.0.0.1', done));
  const b = await chromium.launch({ args: ['--autoplay-policy=no-user-gesture-required'] });
  try {
    const page = await b.newPage({ viewport: { width: 390, height: 600 } });
    page.setDefaultTimeout(10_000);
    await page.goto(`http://localhost:${(server.address() as AddressInfo).port}/`);
    const notes = page.getByTestId('voice-note'), play = page.getByTestId('note-play');
    await notes.nth(2).waitFor();
    assert.equal(await play.nth(0).getAttribute('aria-label'), 'Play voice note from Priya, 2 seconds');
    assert.match(await notes.nth(0).getByTestId('note-words').ariaSnapshot(), /You[\s\S]*img "scream"[\s\S]*that/);

    await play.nth(0).click();
    await page.waitForSelector('[data-testid="note-scream"][data-now]');
    await page.waitForSelector('[data-testid="note-scream"]:not([data-now])');
    await page.waitForSelector('[data-playing]', { state: 'detached' });
    const heard = await page.evaluate(() => window.talk.a);
    assert.equal(heard.at(-1), null, 'the figure falls quiet at the end');
    assert.ok(heard.some((t) => t && t.level > 0.5) && heard.some((t) => t?.scream) && heard.some((t) => t && !t.scream));

    // A second note stops the first, and the same button stops its own.
    await play.nth(0).click();
    await notes.nth(0).and(page.locator('[data-playing]')).waitFor();
    await play.nth(1).click();
    await notes.nth(1).and(page.locator('[data-playing]')).waitFor();
    assert.equal(await page.locator('[data-playing]').count(), 1);
    await play.nth(1).click();
    await page.waitForSelector('[data-playing]', { state: 'detached' });

    await play.nth(2).click();
    await page.waitForFunction(() => window.problems.length === 1);

    await page.emulateMedia({ reducedMotion: 'reduce' });
    assert.equal(await page.evaluate(() => getComputedStyle(document.querySelector('.note-scream i')!).animationName), 'none');
    assert.equal(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), true);
  } finally {
    await b.close();
    server.close();
  }
});
