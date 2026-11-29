// R-3: immutable versions gameId@semver+sha256; matches pinned at start.
// Acceptance: a match on v1.0.0 finishes after v1.1.0 ships.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { symlinkSync, cpSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { Seat, api, cli, createTable, join as joinTable, push, root, withStack } from './lib.ts';

test('a Hex match started on 1.0.0 finishes on 1.0.0 after 1.1.0 ships, and 1.0.0 cannot be overwritten', async () => {
  await withStack(async (stack) => {
    const dir = mkdtempSync(join(tmpdir(), 'bgc-r3-'));
    cpSync(join(root, 'packages/games/hex'), dir, { recursive: true, filter: (f) => !f.includes('node_modules') });
    // The copy builds its UI against the workspace's stack, as a Designer's npm install would provide.
    symlinkSync(join(root, 'node_modules'), join(dir, 'node_modules'), 'junction');
    const manifest = () => JSON.parse(readFileSync(join(dir, 'bgc.json'), 'utf8'));
    writeFileSync(join(dir, 'bgc.json'), JSON.stringify({ ...manifest(), version: '1.0.0' }));
    const v1 = await push(stack, dir);
    assert.match(v1.versionId, /^hex@1\.0\.0\+[0-9a-f]{64}$/);

    const t1 = await createTable(stack, v1.linkToken, 2);
    const a = new Seat(stack, t1.tableId, (await joinTable(stack, t1.tableId, 'a')).token);
    const b = new Seat(stack, t1.tableId, (await joinTable(stack, t1.tableId, 'b')).token);
    let fa = await a.connect();
    await b.connect();
    assert.equal(fa.version, v1.versionId);

    // Ship 1.1.0 with a behaviour change: the refusal for a taken cell is reworded.
    writeFileSync(join(dir, 'bgc.json'), JSON.stringify({ ...manifest(), version: '1.1.0' }));
    const srcFile = join(dir, 'src/index.ts');
    const src = readFileSync(srcFile, 'utf8');
    assert.ok(src.includes('That cell is already taken.'), 'the Hex refusal this check rewords');
    writeFileSync(srcFile, src.replace('That cell is already taken.', 'That cell is already taken (rules 1.1.0).'));
    const v2 = await push(stack, dir);
    assert.match(v2.versionId, /^hex@1\.1\.0\+[0-9a-f]{64}$/);
    assert.notEqual(v2.versionId.split('+')[1], v1.versionId.split('+')[1]);

    // s0 places a stone, then s1 tries the same cell: the refusal shows which version's rules ran.
    const refusalAfterCopy = async (s0: Seat, s1: Seat, id: string) => {
      const f0 = await s0.frameAtLeast(0);
      s0.send({ t: 'move', move: f0.legalMoves[0], clientMoveId: `${id}-a` });
      const placed = await s1.frameAtLeast(f0.seq + 1);
      await s0.frameAtLeast(placed.seq);
      const { q, r } = (f0.legalMoves[0] as any);
      s1.send({ t: 'move', move: { kind: 'place', q, r }, clientMoveId: `${id}-b` });
      return ((await s1.next((m) => m.t === 'error' && m.clientMoveId === `${id}-b`)) as any).error as string;
    };

    // The old link now starts 1.1.0 tables, and they run 1.1.0's rules.
    const t2 = await createTable(stack, v1.linkToken, 2);
    const c = new Seat(stack, t2.tableId, (await joinTable(stack, t2.tableId, 'c')).token);
    const d = new Seat(stack, t2.tableId, (await joinTable(stack, t2.tableId, 'd')).token);
    assert.equal((await c.connect()).version, v2.versionId);
    await d.connect();
    assert.equal(await refusalAfterCopy(c, d, 't2'), 'That cell is already taken (rules 1.1.0).');
    c.close();
    d.close();

    // Table 1 still runs 1.0.0's rules after 1.1.0 shipped, and plays on to the end on them.
    assert.equal(await refusalAfterCopy(a, b, 't1'), 'That cell is already taken.');
    fa = a.latestFrame()!;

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
    writeFileSync(join(dir, 'bgc.json'), JSON.stringify({ ...manifest(), version: '1.0.0' }));
    const again = await cli(['push', dir, '--registry', stack.apiUrl, '--json']);
    assert.notEqual(again.code, 0);
    assert.match(again.stderr + again.stdout, /1\.0\.0.*(exists|immutable)|immutable|already/i);
    const meta = await api(stack, 'GET', `/api/v1/versions/${encodeURIComponent(v1.versionId)}`);
    assert.equal(meta.status, 200);
    assert.equal(meta.body.versionId, v1.versionId);
  });
});
