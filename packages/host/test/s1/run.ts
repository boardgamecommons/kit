// Runs spike S-1 against a deployed probe and prints one line per check; exits 1 if any fails.
// Usage: PROBE_TOKEN=<token> node packages/host/test/s1/run.ts <probe url> [moves, default 1000]
import { isolation, limits, parity, type Run } from './suite.ts';

const [url, moves = '1000'] = process.argv.slice(2);
const token = process.env.PROBE_TOKEN;
if (!url || !token) throw new Error('Usage: PROBE_TOKEN=<token> node packages/host/test/s1/run.ts <probe url> [moves]');

const times: number[] = [];
const run: Run = async (body) => {
  const t = performance.now();
  const res = await fetch(url, { method: 'POST', headers: { authorization: `Bearer ${token}` }, body: JSON.stringify(body) });
  const text = await res.text();
  const ms = performance.now() - t;
  times.push(ms);
  try {
    return { status: res.status, body: JSON.parse(text), ms };
  } catch {
    return { status: res.status, body: { error: `not JSON: ${text.slice(0, 200)}` }, ms };
  }
};

const rows = [...(await isolation(run)), ...(await limits(run)), ...(await parity(run, Number(moves)))];
for (const r of rows) console.log(`${r.ok ? 'pass' : 'FAIL'}  ${r.name}: ${r.detail}`);
times.sort((a, b) => a - b);
console.log(`${times.length} calls, median ${times[times.length >> 1].toFixed(0)} ms, 99th percentile ${times[Math.floor(times.length * 0.99)].toFixed(0)} ms, network included`);
process.exit(rows.every((r) => r.ok) ? 0 : 1);
