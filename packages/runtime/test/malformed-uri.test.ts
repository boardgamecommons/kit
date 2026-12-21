// Regression tests: malformed percent-encoding and invalid URL targets must return HTTP 400
// without crashing the Reference host or returning HTTP 500.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { request as httpRequest } from 'node:http';
import { connect } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { startStack } from '../src/stack.ts';

function rawGet(baseUrl: string, path: string): Promise<{ status: number; headers: Record<string, string | string[] | undefined>; body: string }> {
  const u = new URL(baseUrl);
  return new Promise((resolve, reject) => {
    const req = httpRequest({ hostname: u.hostname, port: u.port, path, method: 'GET' }, (res) => {
      const chunks: Buffer[] = [];
      res.on('data', (c) => chunks.push(Buffer.from(c)));
      res.on('end', () => resolve({ status: res.statusCode ?? 0, headers: res.headers, body: Buffer.concat(chunks).toString('utf8') }));
    });
    req.on('error', reject);
    req.end();
  });
}

function rawUpgrade(baseUrl: string, path: string): Promise<string> {
  const u = new URL(baseUrl);
  return new Promise((resolve, reject) => {
    const socket = connect(Number(u.port), u.hostname, () => {
      socket.write(
        `GET ${path} HTTP/1.1\r\nHost: ${u.host}\r\nConnection: Upgrade\r\nUpgrade: websocket\r\nSec-WebSocket-Key: dGhlIHNhbXBsZSBub25jZQ==\r\nSec-WebSocket-Version: 13\r\n\r\n`,
      );
    });
    const chunks: Buffer[] = [];
    socket.on('data', (c) => chunks.push(Buffer.from(c)));
    socket.on('end', () => resolve(Buffer.concat(chunks).toString('utf8')));
    socket.on('error', reject);
  });
}

test('malformed URI encoding and invalid URL targets return HTTP 400 and keep the stack alive', async () => {
  const dataDir = mkdtempSync(join(tmpdir(), 'bgc-malformed-uri-'));
  const stack = await startStack({ dataDir });
  try {
    // Shell server: malformed percent-encoding and invalid URL target
    for (const badPath of ['/%E0%A4%A', '/%ZZ', '//[']) {
      const res = await rawGet(stack.shellUrl, badPath);
      assert.equal(res.status, 400, `shell ${badPath} should return 400`);
      assert.equal(res.headers['content-type'], 'text/plain');
      assert.equal(res.body, 'Bad request');
    }

    // API route: malformed percent-encoding returns 400 instead of 500
    const apiBad = await rawGet(stack.apiUrl, '/api/v1/versions/%E0%A4%A');
    assert.equal(apiBad.status, 400, 'api malformed percent-encoding should return 400');

    // WebSocket upgrade: malformed URL target returns 400 instead of throwing uncaught TypeError
    const wsBad = await rawUpgrade(stack.shellUrl, '//[');
    assert.match(wsBad, /^HTTP\/1\.1 400 Bad Request\r\n/);

    // Frame server: malformed percent-encoding and invalid URL target return 400 with security headers
    for (const badPath of ['/bundle/v1/ui/%E0%A4%A', '/bundle/%E0%A4%A/ui/index.html', '/bundle/v1/ui/%ZZ', '//[']) {
      const res = await rawGet(stack.sandboxUrl, badPath);
      assert.equal(res.status, 400, `sandbox ${badPath} should return 400`);
      assert.equal(res.headers['content-type'], 'text/plain');
      assert.equal(res.body, 'Bad request');
      assert.ok(typeof res.headers['content-security-policy'] === 'string' && res.headers['content-security-policy'].includes(`frame-ancestors ${stack.shellUrl}`));
      assert.equal(res.headers['x-content-type-options'], 'nosniff');
    }

    // Valid percent-encoding continues to decode normally
    const validEncoded = await rawGet(stack.shellUrl, '/g/no%20such%20link');
    assert.equal(validEncoded.status, 404);

    // Server stays alive and serves subsequent requests normally
    const ok = await rawGet(stack.shellUrl, '/');
    assert.equal(ok.status, 200);
  } finally {
    await stack.stop();
    rmSync(dataDir, { recursive: true, force: true, maxRetries: 5 });
  }
});
