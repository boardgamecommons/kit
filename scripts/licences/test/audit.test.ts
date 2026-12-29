import { test } from 'node:test';
import assert from 'node:assert/strict';
import { audit } from '../../check-licences.ts';

test('fail closed even for tooling, with scoped exceptions only', () => {
  for (const license of ['GPL-3.0', 'AGPL-3.0-only', 'CC-BY-NC-4.0', undefined, 'BUSL-1.1', 'MIT OR GPL-3.0']) {
    assert.equal(audit({ 'node_modules/axe-core': { license, dev: true } }).errors.length, 1);
  }
  assert.equal(audit({ 'node_modules/axe-core': { license: 'MPL-2.0' } }).errors.length, 1);
  assert.equal(audit({ 'node_modules/axe-core': { license: 'MPL-2.0', dev: true } }).tooling.length, 1);
  assert.deepEqual(audit({ 'node_modules/example': { license: 'MIT' } }).errors, []);
});
