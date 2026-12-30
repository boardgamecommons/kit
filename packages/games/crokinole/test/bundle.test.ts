import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { gzipSync } from 'node:zlib';
import { bundleGame } from '../../../cli/src/bundle.ts';

test('Crokinole initial JS and CSS stay within the table budget with GPU effects split out', async () => {
  const { files } = await bundleGame(join(import.meta.dirname, '..'));
  const initial = new Set(['ui/main.js', 'ui/main.css', 'ui/style.css']);
  let bytes = 0;
  for (const path of initial) {
    const source = new TextDecoder().decode(files[path]);
    assert.doesNotMatch(source, /ParticleContainer|MeshRope/);
    for (const [, name] of source.matchAll(/(?:from\s*|import\s*)["']\.\/(chunk-[\w-]+\.js)["']/g)) initial.add('ui/' + name);
    bytes += gzipSync(files[path]).length;
  }
  console.log('Crokinole initial JS + CSS gzip', bytes, 'bytes across', initial.size, 'files');
  const { a1 } = JSON.parse(readFileSync(new URL('../../../../scripts/size-perf.baseline.json', import.meta.url), 'utf8'));
  assert.ok(bytes < 160_000, 'Keep Crokinole under 160 KB gzipped');
  assert.ok(bytes + a1.shellJsCssGzipBudgetBytes <= a1.tableJsCssGzipBudgetBytes);
});
