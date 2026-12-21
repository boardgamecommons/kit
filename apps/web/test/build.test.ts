import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { test } from 'node:test';

const buildScript = resolve(import.meta.dirname, '../build.ts');

test('default production build omits __bgcToken while --test-hooks enables it', () => {
  const out = mkdtempSync(join(tmpdir(), 'bgc-web-build-'));
  const bundlePath = join(out, 'app.js');
  try {
    const testRun = spawnSync(process.execPath, [buildScript, '--test-hooks', '--out', out], { encoding: 'utf8' });
    assert.equal(testRun.status, 0, testRun.stderr || testRun.stdout);
    assert.ok(readFileSync(bundlePath, 'utf8').includes('__bgcToken'), 'test build includes __bgcToken');

    const prodRun = spawnSync(process.execPath, [buildScript, '--out', out], { encoding: 'utf8' });
    assert.equal(prodRun.status, 0, prodRun.stderr || prodRun.stdout);
    assert.ok(!readFileSync(bundlePath, 'utf8').includes('__bgcToken'), 'production build omits __bgcToken');
  } finally {
    rmSync(out, { recursive: true, force: true });
  }
});
