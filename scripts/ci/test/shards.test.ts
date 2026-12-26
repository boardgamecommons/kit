import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import { shard, timings } from '../../test-parts.ts';

const workflow = readFileSync('.github/workflows/check.yml', 'utf8');
const list = (script: string, ...args: string[]): string[] =>
  JSON.parse(execFileSync(process.execPath, [script, '--dry-run', ...args], { encoding: 'utf8' }));

for (const [suite, script] of [['test', 'scripts/test.ts'], ['acceptance', 'scripts/mvp-check']]) {
  test(`the ${suite} matrix runs each file or part exactly once`, () => {
    const files = list(script);
    const timed = suite === 'test' ? list(script, '--timed') : [];
    assert.equal(workflow.match(/^ +- timed$/gm)?.length, 1);
    const others = files.filter((file) => !timed.includes(file));
    const expected = others.flatMap((file) => {
      const time = timings[file];
      return typeof time === 'object' ? Object.keys(time).map((name) => file + ':' + name) : [file + ':'];
    });
    const actual: string[] = [];
    for (const line of workflow.split('\n')) {
      const prefix = '- ' + suite + ' ';
      if (!line.trim().startsWith(prefix)) continue;
      const plan = shard(others, '--shard=' + line.trim().slice(prefix.length));
      for (const [file, names] of Object.entries(plan.parts)) {
        const time = timings[file];
        const seconds = typeof time === 'object' ? names.reduce((sum, name) => sum + time[name], 0) : time ?? 1;
        assert.ok(seconds <= 180, `Split ${file} (${seconds}s) into smaller parts`);
        for (const name of names) actual.push(file + ':' + name);
      }
    }
    assert.deepEqual(actual.sort(), expected.sort());
  });
}

test('invalid shards fail instead of passing with no tests', () => {
  for (const arg of ['--shard=0/2', '--shard=1/0', '--shard=2/1', '--shard=1/3', '--shard=one'])
    assert.throws(() => shard(['a', 'b'], arg), /Invalid shard/);
});
