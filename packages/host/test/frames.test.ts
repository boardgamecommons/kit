// Unit tests for the hosted frame Worker's URI decoding and URL parsing guards.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import frames from '../src/frames.ts';

const SHELL_URL = 'https://play.test';
const FRAMES_URL = 'https://frames.test';

function makeEnv(bundleFiles: Record<string, Uint8Array> = {}) {
  return {
    SHELL_URL,
    FRAMES_URL,
    CATALOG: {
      idFromName: (name: string) => name,
      get: () => ({
        async fetch() {
          return Response.json({ ui: 'ui/index.html', revoked: null });
        },
      }),
    },
    BUNDLES: {
      async get(key: string) {
        const bytes = bundleFiles[key];
        if (!bytes) return null;
        return {
          async arrayBuffer(): Promise<ArrayBuffer> { return new Uint8Array(bytes).buffer; },
          async text() { return new TextDecoder().decode(bytes); },
        };
      },
      async list({ prefix }: { prefix: string }) {
        return { objects: Object.keys(bundleFiles).filter((key) => key.startsWith(prefix)).map((key) => ({ key })), truncated: false };
      },
    },
    ASSETS: {
      async fetch() {
        return new Response('generic', { status: 200 });
      },
    },
  };
}

test('hosted frame Worker returns HTTP 400 with security headers on malformed paths and decodes valid %20 paths', async () => {
  const png = new Uint8Array([0x89, 0x50, 0x4e, 0x47]);
  const env = makeEnv({ 'bundle/v1/assets/my sprite.png': png });

  for (const url of [
    `${FRAMES_URL}/bundle/v1/ui/%E0%A4%A`,
    `${FRAMES_URL}/bundle/%E0%A4%A/ui/index.html`,
    `${FRAMES_URL}/bundle/v1/assets/%ZZ`,
  ]) {
    const res = await frames.fetch(new Request(url), env);
    assert.equal(res.status, 400, `${url} should return 400`);
    assert.equal(await res.text(), 'Bad request');
    assert.ok(res.headers.get('content-security-policy')?.includes(`frame-ancestors ${SHELL_URL}`));
    assert.equal(res.headers.get('x-content-type-options'), 'nosniff');
  }

  // Malformed req.url causing new URL(...) to throw TypeError
  const badUrlRes = await frames.fetch({ url: 'http://[', method: 'GET' } as Request, env);
  assert.equal(badUrlRes.status, 400);
  assert.equal(await badUrlRes.text(), 'Bad request');
  assert.ok(badUrlRes.headers.get('content-security-policy')?.includes(`frame-ancestors ${SHELL_URL}`));
  assert.equal(badUrlRes.headers.get('x-content-type-options'), 'nosniff');

  // Valid percent-encoded asset path still decodes and serves normally
  const ok = await frames.fetch(new Request(`${FRAMES_URL}/bundle/v1/assets/my%20sprite.png`), env);
  assert.equal(ok.status, 200);
  assert.equal(ok.headers.get('content-type'), 'image/png');
  assert.deepEqual(new Uint8Array(await ok.arrayBuffer()), png);
});

test('hosted frame Worker lists what a browser needs to run a version by itself, and nothing of a withdrawn one', async () => {
  const bytes = (text: string) => new TextEncoder().encode(text);
  const env = makeEnv({
    'bundle/v1/rules.js': bytes('rules'),
    'bundle/v1/ui/index.html': bytes('<!doctype html>'),
    'bundle/v1/ui/main.js': bytes('ui'),
    'bundle/v1/assets/a.webp': bytes('art'),
    'bundle/v1/notes.txt': bytes('not served'),
  });
  const page = await frames.fetch(new Request(`${FRAMES_URL}/bundle/v1/ui/index.html`), env);
  assert.equal(page.status, 200);
  assert.match(page.headers.get('content-security-policy') ?? '', /(?:^|; *)sandbox allow-scripts;/);
  const res = await frames.fetch(new Request(`${FRAMES_URL}/bundle/v1/local.json`), env);
  assert.equal(res.status, 200);
  assert.ok(res.headers.get('access-control-allow-origin'), 'the shell fetches it from another origin');
  assert.deepEqual(await res.json(), { rules: 'rules', page: { path: 'ui/index.html', html: '<!doctype html>' }, files: ['ui/main.js', 'assets/a.webp'] });

  assert.equal((await frames.fetch(new Request(`${FRAMES_URL}/bundle/v2/local.json`), env)).status, 404);
  assert.equal((await frames.fetch(new Request(`${FRAMES_URL}/bundle/v1/rules.js`), env)).status, 404);
  // Scripts that import each other in a circle can't run without a server, so that game stays online.
  const loop = makeEnv({ 'bundle/v1/rules.js': bytes('rules'), 'bundle/v1/ui/index.html': bytes('<!doctype html>'), 'bundle/v1/ui/main.js': bytes("import{a}from'./lib/a.js'"), 'bundle/v1/ui/lib/a.js': bytes('export * from "../main.js"') });
  assert.equal((await frames.fetch(new Request(`${FRAMES_URL}/bundle/v1/local.json`), loop)).status, 404);
  const withdrawn = { ...env, CATALOG: { ...env.CATALOG, get: () => ({ fetch: async () => Response.json({ ui: 'ui/index.html', revoked: 'Broken' }) }) } };
  assert.equal((await frames.fetch(new Request(`${FRAMES_URL}/bundle/v1/local.json`), withdrawn)).status, 410);
});
