import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { test } from 'node:test';

const buildScript = resolve(import.meta.dirname, '../build.ts');
const bundlePath = resolve(import.meta.dirname, '../dist/app.js');

test('default production build omits __bgcToken while --test-hooks enables it', () => {
  const testRun = spawnSync(process.execPath, [buildScript, '--test-hooks'], { encoding: 'utf8' });
  assert.equal(testRun.status, 0, testRun.stderr || testRun.stdout);
  assert.ok(readFileSync(bundlePath, 'utf8').includes('__bgcToken'), 'test build includes __bgcToken');

  const prodRun = spawnSync(process.execPath, [buildScript], { encoding: 'utf8' });
  assert.equal(prodRun.status, 0, prodRun.stderr || prodRun.stdout);
  assert.ok(!readFileSync(bundlePath, 'utf8').includes('__bgcToken'), 'production build omits __bgcToken');
});
