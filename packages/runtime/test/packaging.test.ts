// Regression checks for hosted Worker bundling and packed manifest metadata (issue #38).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { cpSync, mkdirSync, mkdtempSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { build } from 'esbuild';

const root = resolve(import.meta.dirname, '../../..');

test('bundling @boardgamecommons/host/api for a Worker target succeeds without node:sqlite', async () => {
  const result = await build({
    stdin: {
      contents: "export { default, Admission, Catalog, MatchRoom, TelemetryEntrypoint, sqlDb } from '@boardgamecommons/host/api';",
      resolveDir: root,
      loader: 'ts',
    },
    bundle: true,
    write: false,
    format: 'esm',
    platform: 'browser',
    target: 'es2022',
    external: ['cloudflare:workers', 'node:crypto', '*.wasm'], // a Worker bundler compiles the engine
    logLevel: 'silent',
  });
  const code = result.outputFiles[0].text;
  assert.ok(code.length > 0, 'Worker bundle should emit output');
  assert.doesNotMatch(code, /node:sqlite/, 'Worker bundle must not reference node:sqlite');
});

test('packed manifests preserve optional/peer/sideEffects metadata and startStack reports missing optional deps', () => {
  const dir = mkdtempSync(join(tmpdir(), 'bgc-pack-meta-'));
  try {
    const out = execFileSync(process.execPath, [join(root, 'scripts/pack-kit.ts'), join(dir, 'pack')], {
      cwd: root,
      encoding: 'utf8',
    });
    const { version, tarballs } = JSON.parse(out.trim().split('\n').at(-1)!) as { version: string; tarballs: string[] };
    const manifestOf = (shortName: string) => {
      const tgz = tarballs.find((t) => t.includes(`boardgamecommons-${shortName}-`));
      assert.ok(tgz, `expected tarball for ${shortName}`);
      return JSON.parse(execFileSync('tar', ['-xOf', tgz, 'package/package.json'], { encoding: 'utf8' }));
    };

    const runtimePkg = manifestOf('runtime');
    assert.deepEqual(Object.keys(runtimePkg.dependencies).sort(), ['@boardgamecommons/core', '@types/qrcode', 'qrcode']);
    assert.equal(runtimePkg.dependencies['@boardgamecommons/core'], version);
    assert.equal(runtimePkg.optionalDependencies['@boardgamecommons/sandbox'], version);
    assert.match(runtimePkg.optionalDependencies.miniflare, /^\^/);
    assert.match(runtimePkg.optionalDependencies.esbuild, /^\^/);

    const tabletopPkg = manifestOf('tabletop');
    assert.equal(tabletopPkg.sideEffects, false);

    const filesOf = (shortName: string) => {
      const tgz = tarballs.find((t) => t.includes(`boardgamecommons-${shortName}-`));
      assert.ok(tgz, `expected tarball for ${shortName}`);
      return new Set(execFileSync('tar', ['-tf', tgz], { encoding: 'utf8' }).trim().split('\n'));
    };

    const shellFiles = filesOf('shell');
    assert.ok(shellFiles.has('package/dist/app.css'), 'shell tarball should include dist/app.css');
    assert.ok(!shellFiles.has('package/src/app.css'), 'shell tarball should omit unexported src/app.css');

    const runtimeFiles = filesOf('runtime');
    assert.ok(runtimeFiles.has('package/dist/stack.js'), 'runtime tarball should include dist/stack.js');
    for (const rel of ['package/src/api.ts', 'package/src/catalog.ts', 'package/src/analytics.ts', 'package/src/security.ts', 'package/src/worker/index.ts']) {
      assert.ok(runtimeFiles.has(rel), `runtime tarball should include ${rel}`);
    }
    assert.ok(!runtimeFiles.has('package/src/stack.ts'), 'runtime tarball should omit unexported src/stack.ts');
    assert.ok(!runtimeFiles.has('package/src/catalog-node.ts'), 'runtime tarball should omit unexported src/catalog-node.ts');

    const sandboxFiles = filesOf('sandbox');
    assert.ok(sandboxFiles.has('package/dist/index.js'), 'sandbox tarball should include dist/index.js');
    assert.ok(sandboxFiles.has('package/dist/worker.js'), 'sandbox tarball should include dist/worker.js');
    assert.ok(sandboxFiles.has('package/src/realm.ts'), 'sandbox tarball should include src/realm.ts');
    assert.ok(sandboxFiles.has('package/src/limits.ts'), 'sandbox tarball should include src/limits.ts');
    assert.ok(!sandboxFiles.has('package/src/index.ts'), 'sandbox tarball should omit unexported src/index.ts');
    assert.ok(!sandboxFiles.has('package/src/worker.ts'), 'sandbox tarball should omit unexported src/worker.ts');

    const shellPkg = manifestOf('shell');
    assert.ok(shellPkg.peerDependencies?.react, 'shell should preserve peerDependencies');

    const presentationPkg = manifestOf('presentation');
    assert.ok(presentationPkg.peerDependencies?.['pixi.js'], 'presentation should preserve peerDependencies');

    // Verify importing @boardgamecommons/runtime without optional deps succeeds, while startStack fails cleanly.
    const isolated = join(dir, 'isolated');
    const nm = join(isolated, 'node_modules');
    mkdirSync(join(nm, '@boardgamecommons'), { recursive: true });
    cpSync(join(dir, 'pack', 'runtime'), join(nm, '@boardgamecommons', 'runtime'), { recursive: true });
    cpSync(join(dir, 'pack', 'core'), join(nm, '@boardgamecommons', 'core'), { recursive: true });
    symlinkSync(join(root, 'node_modules', 'qrcode'), join(nm, 'qrcode'));
    writeFileSync(
      join(isolated, 'check.mjs'),
      `import { startStack } from '@boardgamecommons/runtime';
try {
  await startStack({ dataDir: ${JSON.stringify(join(isolated, 'data'))} });
  process.exit(1);
} catch (e) {
  console.log(e.message);
}\n`,
    );
    const msg = execFileSync(process.execPath, [join(isolated, 'check.mjs')], { cwd: isolated, encoding: 'utf8' }).trim();
    assert.match(msg, /optional package "miniflare"/, `expected actionable missing-package message, got: ${msg}`);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});
