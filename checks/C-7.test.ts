import { test } from 'node:test';
import assert from 'node:assert/strict';
import { symlinkSync, cpSync, existsSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { GAMES, api, cli, core, push, root, withStack } from './lib.ts';
import { bundleGame } from '../packages/cli/src/bundle.ts';

const good = { ai: { art: 'none', audio: 'none', text: 'none', code: 'none' } };
const BAD: [string, object, RegExp][] = [
  ['no ai', { ...good, ai: undefined }, /"ai" is required/],
  ...(['art', 'audio', 'text', 'code'] as const).map((k): [string, object, RegExp] => [`an ai block missing ${k}`, { ...good, ai: Object.fromEntries(Object.entries(good.ai).filter(([x]) => x !== k)) }, new RegExp(`"ai\\.${k}" is required`)]),
  ['an ai value outside none, assisted, generated', { ...good, ai: { ...good.ai, text: 'human' } }, /"ai\.text" is "human", but it must be one of none, assisted, generated/],
];

const hexCopy = () => {
  const dir = mkdtempSync(join(tmpdir(), 'bgc-c7-'));
  cpSync(join(root, 'packages/games/hex'), dir, { recursive: true, filter: (f) => !f.includes('node_modules') });
  // The copy builds its UI against the workspace's stack, as a Designer's npm install would provide.
  symlinkSync(join(root, 'node_modules'), join(dir, 'node_modules'), 'junction');
  const base = JSON.parse(readFileSync(join(dir, 'bgc.json'), 'utf8'));
  const write = (fields: object) => writeFileSync(join(dir, 'bgc.json'), JSON.stringify({ ...base, ...fields }));
  return { dir, write };
};

test('bgc push refuses a bad AI disclosure and publishes nothing', async () => {
  await withStack(async (stack) => {
    const { dir, write } = hexCopy();
    for (const [label, fields, message] of BAD) {
      write(fields);
      const run = await cli(['push', dir, '--registry', stack.apiUrl, '--json']);
      assert.notEqual(run.code, 0, `${label} was pushed`);
      assert.match(run.stderr, message, label);
    }
    write(good);
    const { version } = JSON.parse(readFileSync(join(dir, 'bgc.json'), 'utf8'));
    assert.ok((await push(stack, dir)).versionId.startsWith(`hex@${version}+`), 'the same semver is still free after the refusals');
  });
});

test('bgc push refuses a bad AI disclosure before it uploads anything', async () => {
  const { dir, write } = hexCopy();
  for (const [label, fields, message] of BAD) {
    write(fields);
    const run = await cli(['push', dir, '--registry', 'http://127.0.0.1:9']);
    assert.notEqual(run.code, 0, label);
    assert.match(run.stderr, message, `${label}: ${run.stderr.slice(0, 200)}`);
  }
});

test('POST /api/v1/publish refuses bad AI disclosure with the same message', async () => {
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

test('published versions include AI disclosure', async () => {
  await withStack(async (stack) => {
    const { dir, write } = hexCopy();
    const fields = { ai: { art: 'generated', audio: 'none', text: 'assisted', code: 'assisted' } };
    write(fields);
    const { versionId } = await push(stack, dir);
    const res = await api(stack, 'GET', `/api/v1/versions/${encodeURIComponent(versionId)}`);
    assert.equal(res.status, 200);
    assert.deepEqual(res.body.ai, fields.ai);
  });
});

test('reference games and `bgc init` output have valid AI disclosure', async () => {
  const { manifestProblem } = await core();
  for (const g of GAMES) assert.equal(manifestProblem(JSON.parse(readFileSync(join(root, 'packages/games', g, 'bgc.json'), 'utf8'))), null, g);
  const cwd = mkdtempSync(join(tmpdir(), 'bgc-c7-init-'));
  const run = await cli(['init', 'my-game', '--template', 'cards'], { cwd });
  assert.equal(run.code, 0, run.stderr);
  assert.ok(existsSync(join(cwd, 'my-game/bgc.json')));
  assert.equal(manifestProblem(JSON.parse(readFileSync(join(cwd, 'my-game/bgc.json'), 'utf8'))), null);
});
