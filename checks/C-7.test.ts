// C-7 (P1): manifest with SPDX code and asset licences and AI disclosure per asset type (art, audio, text, code).
// Acceptance: push rejects a manifest without them.
// Both gates are checked: `bgc push` (before upload) and a direct POST /api/v1/publish (400), with the same words.
// A refused manifest must leave nothing behind: afterwards the same semver publishes, so no version or semver was held.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { cpSync, existsSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { GAMES, api, cli, core, push, root, withStack } from './lib.ts';
import { bundleGame } from '../packages/cli/src/bundle.ts';

const good = { licence: { code: 'MIT', assets: 'CC-BY-4.0' }, ai: { art: 'none', audio: 'none', text: 'none', code: 'none' } };
const BAD: [string, object, RegExp][] = [
  ['no licence', { ...good, licence: undefined }, /"licence" is required/],
  ['a licence missing assets', { ...good, licence: { code: 'MIT' } }, /"licence\.assets" is required/],
  ['an invalid SPDX id', { ...good, licence: { code: 'MIT-ish', assets: 'CC-BY-4.0' } }, /"licence\.code" is "MIT-ish".*"MIT-ish" is not a licence id/],
  ['a malformed expression', { ...good, licence: { code: 'MIT AND', assets: 'CC-BY-4.0' } }, /"licence\.code" is "MIT AND".*ends where a licence id is expected/],
  ['no ai', { ...good, ai: undefined }, /"ai" is required/],
  ['an ai block missing audio', { ...good, ai: { art: 'none', text: 'none', code: 'none' } }, /"ai\.audio" is required/],
  ['a licence missing code', { ...good, licence: { assets: 'CC-BY-4.0' } }, /"licence\.code" is required/],
  ['an invalid SPDX id in assets', { ...good, licence: { code: 'MIT', assets: 'CC-BY-5.0' } }, /"licence\.assets" is "CC-BY-5\.0"/],
  ...(['art', 'text', 'code'] as const).map((k): [string, object, RegExp] => [`an ai block missing ${k}`, { ...good, ai: Object.fromEntries(Object.entries(good.ai).filter(([x]) => x !== k)) }, new RegExp(`"ai\\.${k}" is required`)]),
  ['an ai value outside none, assisted, generated', { ...good, ai: { ...good.ai, text: 'human' } }, /"ai\.text" is "human", but it must be one of none, assisted, generated/],
];

const hexCopy = () => {
  const dir = mkdtempSync(join(tmpdir(), 'bgc-c7-'));
  cpSync(join(root, 'packages/games/hex'), dir, { recursive: true, filter: (f) => !f.includes('node_modules') });
  const base = JSON.parse(readFileSync(join(dir, 'bgc.json'), 'utf8'));
  const write = (fields: object) => writeFileSync(join(dir, 'bgc.json'), JSON.stringify({ ...base, ...fields }));
  return { dir, write };
};

test('bgc push refuses a bad manifest, names the field, and publishes nothing', async () => {
  await withStack(async (stack) => {
    const { dir, write } = hexCopy();
    for (const [label, fields, message] of BAD) {
      write(fields);
      const run = await cli(['push', dir, '--registry', stack.apiUrl, '--json']);
      assert.notEqual(run.code, 0, `${label} was pushed`);
      assert.match(run.stderr, message, label);
    }
    write(good);
    assert.match((await push(stack, dir)).versionId, /^hex@1\.0\.0\+/, 'the same semver is still free after the refusals');
  });
});

test('bgc push refuses a bad manifest before it uploads anything', async () => {
  const { dir, write } = hexCopy();
  for (const [label, fields, message] of BAD) {
    write(fields);
    // No runtime listens here, so only a refusal before upload can carry the manifest message.
    const run = await cli(['push', dir, '--registry', 'http://127.0.0.1:9']);
    assert.notEqual(run.code, 0, label);
    assert.match(run.stderr, message, `${label}: ${run.stderr.slice(0, 200)}`);
  }
});

test('POST /api/v1/publish refuses the same manifests with 400 and the same message', async () => {
  await withStack(async (stack) => {
    const { dir, write } = hexCopy();
    write(good);
    const { manifest, files } = await bundleGame(dir);
    const post = (fields: object) =>
      api(stack, 'POST', '/api/v1/publish', {
        manifest: { ...manifest, ...fields, minSeats: 2, maxSeats: 2 },
        files: Object.fromEntries(Object.entries(files).map(([p, b]) => [p, Buffer.from(b).toString('base64')])),
      });
    for (const [label, fields, message] of BAD) {
      write(fields);
      const cliRun = await cli(['push', dir, '--registry', stack.apiUrl, '--json']);
      const res = await post(fields);
      assert.equal(res.status, 400, label);
      assert.match(res.body.error, message, label);
      assert.ok(cliRun.stderr.includes(res.body.error), `${label}: the CLI and the API say the same thing`);
    }
    assert.equal((await post(good)).status, 200, 'a valid manifest publishes, so the refusals held no semver');
  });
});

test('a compound licence expression publishes and GET /api/v1/versions/:id returns the licence and ai fields', async () => {
  await withStack(async (stack) => {
    const { dir, write } = hexCopy();
    const fields = { licence: { code: 'MIT OR Apache-2.0', assets: 'CC-BY-4.0 AND LicenseRef-artist' }, ai: { art: 'generated', audio: 'none', text: 'assisted', code: 'assisted' } };
    write(fields);
    const { versionId } = await push(stack, dir);
    const res = await api(stack, 'GET', `/api/v1/versions/${encodeURIComponent(versionId)}`);
    assert.equal(res.status, 200);
    assert.deepEqual(res.body.licence, fields.licence);
    assert.deepEqual(res.body.ai, fields.ai);
  });
});

test('every reference game and `bgc init` output carries a valid manifest', async () => {
  const { manifestProblem } = await core();
  for (const g of GAMES) assert.equal(manifestProblem(JSON.parse(readFileSync(join(root, 'packages/games', g, 'bgc.json'), 'utf8'))), null, g);
  const cwd = mkdtempSync(join(tmpdir(), 'bgc-c7-init-'));
  const run = await cli(['init', 'my-game', '--template', 'cards'], { cwd });
  assert.equal(run.code, 0, run.stderr);
  assert.ok(existsSync(join(cwd, 'my-game/bgc.json')));
  assert.equal(manifestProblem(JSON.parse(readFileSync(join(cwd, 'my-game/bgc.json'), 'utf8'))), null);
});

test('NC and ND asset licences are accepted', async () => {
  const { manifestProblem } = await core();
  for (const assets of ['CC-BY-NC-4.0', 'CC-BY-NC-SA-4.0', 'CC-BY-ND-4.0', 'CC-BY-NC-ND-4.0'])
    assert.equal(manifestProblem({ id: 'g', name: 'G', semver: '1.0.0', ...good, licence: { code: 'MIT', assets } }), null, assets);
});
