// Runs every package's, reference game's and app's own tests, and the load scripts'.
// Tests that hold the sandbox and the turn clock to real time run first and alone: beside a dozen browsers they would measure the machine
// instead. The rest share half the cores, because each browser suite keeps about two busy.
// Usage: node scripts/test.ts [--timed | --shard=i/n] [--dry-run]
import { shard } from './test-parts.ts';
import { spawnSync } from 'node:child_process';
import { globSync } from 'node:fs';
import { availableParallelism } from 'node:os';
import { resolve, sep } from 'node:path';

const TIMED = ['packages/sandbox/test/', 'packages/runtime/test/turn-clock.test.ts'];

/** A test that waits for something that never comes fails by name, instead of holding CI until its six-hour limit. */
const TEST_TIMEOUT_MS = 10 * 60_000;

const cwd = resolve(import.meta.dirname, '..');
const files = globSync(['packages/*/test/**/*.test.ts', 'packages/games/*/test/**/*.test.ts', 'apps/*/test/**/*.test.ts', 'scripts/*/test/*.test.ts'], { cwd }).map((f) => f.split(sep).join('/')).sort();
const timed = files.filter((f) => TIMED.some((t) => f.startsWith(t)));
for (const t of TIMED) if (!timed.some((f) => f.startsWith(t))) throw new Error(`scripts/test.ts: nothing matches ${t}; update TIMED.`);

let failed = false;
const run = (these: string[], concurrency: number) => {
  failed = spawnSync(process.execPath, ['--test', `--test-concurrency=${concurrency}`, `--test-timeout=${TEST_TIMEOUT_MS}`, ...these], { cwd, stdio: 'inherit' }).status !== 0 || failed;
};
const others = files.filter((f) => !timed.includes(f));
const args = process.argv.slice(2).filter((a) => a !== '--dry-run');
if (args.length > 1) throw new Error('Expected --timed or --shard=i/n');
const [arg] = args;
const plan = arg && arg !== '--timed' ? shard(others, arg) : null;
if (process.argv.includes('--dry-run')) {
  console.log(JSON.stringify(plan ?? (arg ? timed : files)));
  process.exit(0);
}
if (!arg || arg === '--timed') run(timed, 1);
if (plan) process.env.BGC_TEST_PARTS = JSON.stringify(plan.parts);
if (arg !== '--timed') run(plan ? Object.keys(plan.parts) : others, Math.max(2, Math.floor(availableParallelism() / 2)));
process.exit(failed ? 1 : 0);
