// Designer diagnostics (ticket 73): bgc replay finds where a finished table and the local rules part ways, and
// bgc fuzz --seed plays one admission match again.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import { hostOf, playBots, startMatch, stateHash, type MatchRecord } from '@boardgamecommons/core';
import { cli, jsonOut } from '../../../checks/lib.ts';
import { loadGame } from '../src/load.ts';

const TABLE = 'ab'.repeat(16);

async function serving(record: object, fn: (link: string) => Promise<void>) {
  const server = createServer((req, res) => {
    const ok = req.url === `/api/v1/tables/${TABLE}/replay`;
    res.writeHead(ok ? 200 : 404, { 'content-type': 'application/json' }).end(JSON.stringify(ok ? record : { error: 'No such table.' }));
  });
  await new Promise<void>((done) => server.listen(0, '127.0.0.1', done));
  try {
    await fn(`http://127.0.0.1:${(server.address() as { port: number }).port}/t/${TABLE}`);
  } finally {
    server.close();
  }
}

test('bgc replay matches a finished table, and names the move where a changed table diverges', async () => {
  const host = hostOf(await loadGame('hex'));
  const rec: MatchRecord = await playBots(host, await startMatch(host, { version: 'hex@1.0.0', seats: ['s0', 's1'], bots: ['s0', 's1'], seed: 'diag' }));
  const record = { version: rec.version, seats: rec.seats, bots: rec.bots, seed: rec.seed, log: rec.log, finalHash: stateHash(rec.state) };
  assert.ok(rec.log.length > 3);

  await serving(record, async (link) => {
    const same = await cli(['replay', 'hex', link, '--json']);
    assert.equal(same.code, 0, same.stderr);
    assert.deepEqual(jsonOut(same), { version: 'hex@1.0.0', moves: rec.log.length, hash: record.finalHash, matches: true, divergedAt: null, error: null });
  });
  // The second move replayed onto the first move's cell no longer applies.
  const log = rec.log.map((e) => (e.seq === 2 ? { ...e, move: rec.log[0].move } : e));
  await serving({ ...record, log }, async (link) => {
    const run = await cli(['replay', 'hex', link]);
    assert.equal(run.code, 1);
    assert.match(run.stdout, /diverged: move 2 no longer applies/);
  });
  await serving({ ...record, finalHash: 'f'.repeat(64) }, async (link) => {
    assert.equal(jsonOut(await cli(['replay', 'hex', link, '--json'])).divergedAt, 'final');
    const missing = await cli(['replay', 'hex', link.replace(TABLE, 'cd'.repeat(16))]);
    assert.match(missing.stderr, /No such table\./);
  });
});

test('bgc fuzz --seed plays one match, and refuses a seed that is not a number', async () => {
  const one = await cli(['fuzz', 'hex', '--seed', '4', '--json']);
  assert.equal(one.code, 0, one.stderr);
  assert.deepEqual(jsonOut(one), { leaks: 0, nondeterministic: 0 });
  const bad = await cli(['fuzz', 'hex', '--seed', 'x']);
  assert.equal(bad.code, 1);
  assert.match(bad.stderr, /--seed must be a problem's seed number/);
});
