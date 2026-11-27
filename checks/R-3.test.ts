// R-3: immutable versions gameId@semver+sha256; matches pinned at start.
// Acceptance: a match on v1.0.0 finishes after v1.1.0 ships.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { cpSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { Seat, api, cli, createTable, join as joinTable, push, root, withStack } from './lib.ts';

test('a Hex match started on 1.0.0 finishes on 1.0.0 after 1.1.0 ships, and 1.0.0 cannot be overwritten', async () => {
  await withStack(async (stack) => {
    const dir = mkdtempSync(join(tmpdir(), 'bf-r3-'));
    cpSync(join(root, 'packages/games/hex'), dir, { recursive: true, filter: (f) => !f.includes('node_modules') });
    const manifest = () => JSON.parse(readFileSync(join(dir, 'boardfolk.json'), 'utf8'));
    writeFileSync(join(dir, 'boardfolk.json'), JSON.stringify({ ...manifest(), version: '1.0.0' }));
    const v1 = await push(stack, dir);
    assert.match(v1.versionId, /^hex@1\.0\.0\+[0-9a-f]{64}$/);

    const t1 = await createTable(stack, v1.linkToken, 2);
    const a = new Seat(stack, t1.tableId, (await joinTable(stack, t1.tableId, 'a')).token);
    const b = new Seat(stack, t1.tableId, (await joinTable(stack, t1.tableId, 'b')).token);
    let fa = await a.connect();
    await b.connect();
    assert.equal(fa.version, v1.versionId);

    // Ship 1.1.0 with a visible rule change in the source (a comment changes the hash; that is enough).
    writeFileSync(join(dir, 'boardfolk.json'), JSON.stringify({ ...manifest(), version: '1.1.0' }));
    const srcFile = join(dir, 'src/index.ts');
    writeFileSync(srcFile, `${readFileSync(srcFile, 'utf8')}\n// 1.1.0\n`);
    const v2 = await push(stack, dir);
    assert.match(v2.versionId, /^hex@1\.1\.0\+[0-9a-f]{64}$/);
    assert.notEqual(v2.versionId.split('+')[1], v1.versionId.split('+')[1]);

    // The old link now starts 1.1.0 tables, but table 1 stays on 1.0.0 to the end.
    const t2 = await createTable(stack, v1.linkToken, 2);
    const c = new Seat(stack, t2.tableId, (await joinTable(stack, t2.tableId, 'c')).token);
    assert.equal((await c.connect()).version, v2.versionId);
    c.close();

    let f = fa;
    for (let i = 0; i < 200 && !f.outcome; i++) {
      const mover = f.activeSeats.includes('s0') ? a : b;
      const mf = mover.latestFrame()!;
      mover.send({ t: 'move', move: mf.legalMoves[0], clientMoveId: `r3-${i}` });
      f = await a.frameAtLeast(f.seq + 1);
      await b.frameAtLeast(f.seq);
      assert.equal(f.version, v1.versionId, 'table 1 stays pinned');
    }
    assert.ok(f.outcome, 'the 1.0.0 match finished');
    a.close();
    b.close();

    // Re-pushing 1.0.0 with different content is refused: versions are immutable.
    writeFileSync(join(dir, 'boardfolk.json'), JSON.stringify({ ...manifest(), version: '1.0.0' }));
    const again = await cli(['push', dir, '--registry', stack.apiUrl, '--json']);
    assert.notEqual(again.code, 0);
    assert.match(again.stderr + again.stdout, /1\.0\.0.*(exists|immutable)|immutable|already/i);
    const meta = await api(stack, 'GET', `/api/v1/versions/${encodeURIComponent(v1.versionId)}`);
    assert.equal(meta.status, 200);
    assert.equal(meta.body.versionId, v1.versionId);
  });
});
