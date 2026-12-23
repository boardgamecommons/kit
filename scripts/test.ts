// Runs every package's, reference game's and app's own tests, and the load scripts'.
// Tests that hold the sandbox and the turn clock to real time run first and alone: beside a dozen browsers they would measure the machine
// instead. The rest share half the cores, because each browser suite keeps about two busy.
// Usage: node scripts/test.ts   (npm run check runs it)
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
run(timed, 1);
run(files.filter((f) => !timed.includes(f)), Math.max(2, Math.floor(availableParallelism() / 2)));
process.exit(failed ? 1 : 0);
