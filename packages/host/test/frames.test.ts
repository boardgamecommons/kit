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
        return { async arrayBuffer(): Promise<ArrayBuffer> { return new Uint8Array(bytes).buffer; } };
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
