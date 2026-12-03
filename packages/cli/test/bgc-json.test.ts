// Ticket 66: bgc.json only gains optional fields, so a newer bgc reads a bgc.json that Kit 0.1.0's `bgc init` wrote.
// The fixture is frozen at 0.1.0's shape: never add a field to it.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, relative } from 'node:path';
import { bundleGame, readManifest } from '../src/bundle.ts';

const old = join(import.meta.dirname, 'fixtures/kit-0.1.0');

test('a Kit 0.1.0 bgc.json still reads and bundles, published as Host protocol v1', async () => {
  const m = readManifest(old);
  assert.equal(m.id, 'old-game');
  assert.equal(m.hostProtocol, undefined);
  const { manifest, files } = await bundleGame(old);
  assert.equal(manifest.hostProtocol, 1, 'a bgc.json with no hostProtocol is published as v1');
  assert.equal(JSON.parse(new TextDecoder().decode(files['bgc.json'])).hostProtocol, 1);
});

test('a new field with the wrong type is refused with a bgc.json message', () => {
  const dir = mkdtempSync(join(tmpdir(), 'bgc-json-'));
  try {
    const base = { ...JSON.parse(readFileSync(join(old, 'bgc.json'), 'utf8')), rules: relative(dir, join(old, '../../../../../checks/fixtures/hostile/src/index.ts')) };
    for (const [field, value] of [['hostProtocol', '1'], ['licence', 1], ['assetLicences', 'CC0-1.0']] as const) {
      writeFileSync(join(dir, 'bgc.json'), JSON.stringify({ ...base, [field]: value }));
      assert.throws(() => readManifest(dir), new RegExp(`bgc.json: "${field}"`));
    }
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});
