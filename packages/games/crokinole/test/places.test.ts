// A flick is worked out on the host, on each player's device and again in a replay, so all of them have to put every disc in the same place.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { join } from 'node:path';
import { build } from 'esbuild';
import { createSandboxPool } from '@boardgamecommons/sandbox';
import { browser } from '../../../../checks/lib.ts';
import { places } from './places.ts';

const FLICKS = 10_008;

test('10,000 flicks end in the same places in Node, in the sandbox and in Chromium', async () => {
  const { outputFiles } = await build({ entryPoints: [join(import.meta.dirname, 'places.ts')], bundle: true, write: false, format: 'iife', target: 'es2022' });
  const code = outputFiles[0].text;
  const parts = Array.from({ length: FLICKS / 12 / 6 }, (_, i) => ({ from: i * 72, to: (i + 1) * 72 }));
  const node = parts.map((p) => places(p.from, p.to));
  assert.ok(node.reduce((n, p) => n + p.hits, 0) > FLICKS, 'the boards are busy enough to mean something');

  const pool = createSandboxPool({ size: 2 });
  const b = await browser();
  try {
    const [sandbox, page] = [Promise.all(parts.map(async (p) => JSON.parse(await pool.run(code, 'places', JSON.stringify(p), { cpuMs: 10_000 })))), await b.newPage()];
    await page.addScriptTag({ content: code });
    assert.deepEqual(await page.evaluate((all) => all.map((p) => JSON.parse((globalThis as any).__bgc('places', JSON.stringify(p)))), parts), node, 'Chromium');
    assert.deepEqual(await sandbox, node, 'the sandbox');
  } finally {
    await Promise.all([pool.close(), b.close()]);
  }
});
