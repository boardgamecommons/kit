// Gates packed Kit tarball sizes and apps/web/dist raw/gzipped bytes against scripts/size-perf.baseline.json,
// and provides a deterministic --bench microbenchmark mode for sandbox, kernel, MCTS and 1,000-match Hearts.
// Usage: node scripts/check-size-perf-baseline.ts [--bench] [--all] [--json] [--update] [--table-gzip-bytes <bytes>]
import { execFileSync } from 'node:child_process';
import { existsSync, mkdtempSync, readdirSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { basename, join, relative, resolve } from 'node:path';
import { performance } from 'node:perf_hooks';
import { gzipSync } from 'node:zlib';

const root = resolve(import.meta.dirname, '..');
const baselinePath = join(root, 'scripts/size-perf.baseline.json');
const argv = process.argv.slice(2);
const args = new Set(argv);
const runBench = args.has('--bench') || args.has('--all');
const runSize = !args.has('--bench') || args.has('--all');
const asJson = args.has('--json');
const update = args.has('--update');

function parsePositiveIntFlag(flag: string): number | undefined {
  for (let i = 0; i < argv.length; i++) {
    const token = argv[i];
    if (token !== flag && !token.startsWith(`${flag}=`)) continue;
    const raw = token.startsWith(`${flag}=`) ? token.slice(flag.length + 1) : argv[i + 1];
    if (!raw || !/^\d+$/.test(raw) || Number(raw) <= 0 || !Number.isSafeInteger(Number(raw))) {
      throw new Error(`${flag} requires a positive integer byte count (got ${JSON.stringify(raw ?? '')}).`);
    }
    return Number(raw);
  }
  return undefined;
}
const tableGzipBytesArg = parsePositiveIntFlag('--table-gzip-bytes');

interface SizeBudget { bytes: number; budgetBytes: number }
interface DistBudget { rawBytes: number; gzipBytes: number; rawBudgetBytes: number; gzipBudgetBytes: number }
interface LatencyBudget { p50: number; p95: number; p95Budget: number; opsPerSec: number }
interface Baseline {
  commit: string;
  sizeHeadroomPct: number;
  perfHeadroomMultiplier: number;
  tarballs: Record<string, SizeBudget>;
  tarballsTotal: SizeBudget;
  webDist: Record<string, DistBudget>;
  webDistTotal: DistBudget;
  a1: { shellJsCssGzipBytes: number; shellJsCssGzipBudgetBytes: number; tableJsCssGzipBytes: number; tableJsCssGzipBudgetBytes: number };
  perf: {
    sandboxNormalCallMs: LatencyBudget;
    sandboxLoopKillMs: LatencyBudget;
    sandboxNeighbourMs: LatencyBudget;
    sandboxBotCallMs: LatencyBudget;
    kernelTickUs: LatencyBudget;
    mctsRolloutMs: LatencyBudget;
    hearts1000MatchesMs: { ms: number; budgetMs: number; matchesPerSec: number };
  };
}

const pctBudget = (n: number, pct: number) => Math.ceil(n * (1 + pct / 100));
const round = (n: number, d = 2) => Number(n.toFixed(d));
const deltaStr = (actual: number, base: number, unit = 'B') => `${actual >= base ? '+' : ''}${round(actual - base, unit === 'B' ? 0 : 2)} ${unit}`;
const pctile = (xs: number[], p: number) => [...xs].sort((a, b) => a - b)[Math.min(xs.length - 1, Math.floor((xs.length - 1) * p))];
const walk = (dir: string): string[] => readdirSync(dir).sort().flatMap((f) => { const p = join(dir, f); return statSync(p).isDirectory() ? walk(p) : [p]; });
const formatJson = (obj: unknown) => `${JSON.stringify(obj, null, 2).replace(/\{\n\s+([^{}\[\]]+?)\n\s+\}/g, (_, inner: string) => `{ ${inner.replace(/\n\s+/g, ' ')} }`)}\n`;

function measureSizes() {
  const out = mkdtempSync(join(tmpdir(), 'bgc-size-'));
  const env = { ...process.env, BGC_TEST_HOOKS: '0' }; // the published build, whatever the caller tests with
  try {
    const stdout = execFileSync(process.execPath, [join(root, 'scripts/pack-kit.ts'), out], { cwd: root, env, encoding: 'utf8' });
    const { version, tarballs: files } = JSON.parse(stdout.trim().split(/\r?\n/).filter(Boolean).at(-1)!) as { version: string; tarballs: string[] };
    const tarballs: Record<string, number> = {};
    for (const file of files) tarballs[basename(file).replace(`-${version}.tgz`, '').replace(/^boardgamecommons-/, '')] = statSync(file).size;
    // Build the production shell into an isolated temp folder so clean checkouts pass and working-tree apps/web/dist is never touched or read.
    const distDir = join(out, 'web-dist');
    execFileSync(process.execPath, [join(root, 'apps/web/build.ts'), '--out', distDir], {
      cwd: root,
      env,
      stdio: 'ignore',
    });
    const webDist: Record<string, { rawBytes: number; gzipBytes: number }> = {};
    for (const file of walk(distDir)) {
      const buf = readFileSync(file);
      webDist[relative(distDir, file).replace(/\\/g, '/')] = { rawBytes: buf.length, gzipBytes: gzipSync(buf).length };
    }
    const tarballsTotal = Object.values(tarballs).reduce((a, b) => a + b, 0);
    const webDistTotal = Object.values(webDist).reduce((a, b) => ({ rawBytes: a.rawBytes + b.rawBytes, gzipBytes: a.gzipBytes + b.gzipBytes }), { rawBytes: 0, gzipBytes: 0 });
    return { tarballs, tarballsTotal, webDist, webDistTotal };
  } finally {
    rmSync(out, { recursive: true, force: true });
  }
}

async function runMicrobenchmarks() {
  const [{ createSandboxPool }, { act, createRng, frameFor, hostOf, mcts, startMatch }, { bots }, heartsMod, hexMod] = await Promise.all([
    import('@boardgamecommons/sandbox'),
    import('@boardgamecommons/core'),
    import('../packages/cli/src/play.ts'),
    import('../packages/games/hearts/src/index.ts'),
    import('../packages/games/hex/src/index.ts'),
  ]);
  const hearts = heartsMod.default;
  const hex = hexMod.default;
  const bundle = (body: string) => `globalThis.__bgc = (op, argsJson) => { ${body} };`;
  const OK = bundle(`return JSON.stringify({ op, args: JSON.parse(argsJson) });`);
  const LOOP = bundle(`for (;;) {}`);
  const SPIN = bundle(`let i = 0; while (i < 3e6) i++; return String(i);`);
  const pool = createSandboxPool({ size: 2 });
  const normalMs: number[] = [], killMs: number[] = [], neighbourMs: number[] = [], botMs: number[] = [];
  try {
    for (let i = 0; i < 10; i++) await pool.run(OK, 'warm', String(i));
    for (let i = 0; i < 200; i++) { const t = performance.now(); await pool.run(OK, 'ok', String(i)); normalMs.push(performance.now() - t); }
    for (let r = 0; r < 5; r++) {
      const tKill = performance.now();
      const attack = pool.run(LOOP, 'attack', '{}').then(() => 0, () => performance.now() - tKill);
      for (let i = 0; i < 5; i++) { const tN = performance.now(); await pool.run(OK, 'ok', String(i)); neighbourMs.push(performance.now() - tN); }
      killMs.push(await attack);
      await new Promise((res) => setTimeout(res, 25));
    }
    for (let i = 0; i < 5; i++) { const t = performance.now(); await pool.run(SPIN, 'bot', '{}', { cpuMs: 2000 }); botMs.push(performance.now() - t); }
  } finally {
    await pool.close();
  }

  const host = hostOf(hearts);
  const seats = ['s0', 's1', 's2', 's3'];
  const tickUs: number[] = [];
  let rec = await startMatch(host, { version: 'hearts@0.0.0+bench', seats, bots: [], seed: 'bench-kernel-1' });
  for (let i = 0; i < 220; i++) {
    if ((await host.status(rec.state)).outcome) rec = await startMatch(host, { version: 'hearts@0.0.0+bench', seats, bots: [], seed: `bench-kernel-${i}` });
    const seat = (await host.status(rec.state)).activeSeats[0];
    const moves = hearts.getLegalMoves(rec.state as any, seat);
    const move = moves[createRng(`bench-kernel:${i}`).int(moves.length)];
    const t = performance.now();
    const res = await act(host, rec, seat, { kind: 'move', move });
    if (!res.ok) throw new Error(`kernel bench move failed: ${res.error}`);
    rec = res.rec;
    await frameFor(host, rec, seat);
    if (i >= 20) tickUs.push((performance.now() - t) * 1000);
  }

  const hexState = hex.setup({ seats: ['s0', 's1'], rng: createRng('bench-mcts-setup') });
  const mctsMs: number[] = [];
  for (let i = 0; i < 22; i++) {
    const t = performance.now();
    mcts(hex, hexState, 's0', createRng(`bench-mcts:${i}`), { iterations: 50 });
    if (i >= 2) mctsMs.push(performance.now() - t);
  }

  const tHearts = performance.now();
  const heartsRun = await bots(hearts, 1000, 'random');
  const heartsMs = performance.now() - tHearts;
  if (heartsRun.result.deadlocks !== 0 || heartsRun.result.completed !== 1000) throw new Error(`Hearts benchmark failed: ${JSON.stringify(heartsRun.result)}`);

  const stat = (xs: number[], scale = 1000) => {
    const p50 = round(pctile(xs, 0.5), 3);
    return { p50, p95: round(pctile(xs, 0.95), 3), opsPerSec: round(scale / Math.max(p50, 0.001), 1) };
  };
  return {
    sandboxNormalCallMs: stat(normalMs),
    sandboxLoopKillMs: stat(killMs),
    sandboxNeighbourMs: stat(neighbourMs),
    sandboxBotCallMs: stat(botMs),
    kernelTickUs: stat(tickUs, 1_000_000),
    mctsRolloutMs: stat(mctsMs),
    hearts1000MatchesMs: { ms: round(heartsMs, 1), matchesPerSec: round(1000 / (heartsMs / 1000), 1) },
  };
}

const existing: Baseline | null = existsSync(baselinePath) ? JSON.parse(readFileSync(baselinePath, 'utf8')) : null;
if (!existing && !update) throw new Error(`Missing ${baselinePath}. Run with --update to create it.`);
const sizeHeadroom = existing?.sizeHeadroomPct ?? 5;
const perfMult = existing?.perfHeadroomMultiplier ?? 4;
const failures: string[] = [];
const warnings: string[] = [];
const report: Record<string, unknown> = {};

if (runSize) {
  const measured = measureSizes();
  report.size = measured;
  if (existing && !update) {
    const pad = (s: string | number, n: number) => String(s).padEnd(n);
    const rows = ['\nPacked tarballs:', `${pad('Package', 16)}${pad('Baseline', 11)}${pad('Actual', 11)}${pad('Delta', 12)}${pad('Budget', 11)}Status`];
    for (const [k, bytes] of Object.entries(measured.tarballs)) {
      const b = existing.tarballs[k];
      const ok = !!b && bytes <= b.budgetBytes;
      if (!ok) failures.push(`tarball ${k}: ${bytes} B exceeds budget ${b?.budgetBytes ?? 0} B (${deltaStr(bytes, b?.bytes ?? 0)})`);
      rows.push(`${pad(k, 16)}${pad(b?.bytes ?? 0, 11)}${pad(bytes, 11)}${pad(deltaStr(bytes, b?.bytes ?? 0), 12)}${pad(b?.budgetBytes ?? 0, 11)}${ok ? 'OK' : 'OVER'}`);
    }
    const totOk = measured.tarballsTotal <= existing.tarballsTotal.budgetBytes;
    if (!totOk) failures.push(`tarballs total: ${measured.tarballsTotal} B exceeds budget ${existing.tarballsTotal.budgetBytes} B (${deltaStr(measured.tarballsTotal, existing.tarballsTotal.bytes)})`);
    rows.push(`${pad('TOTAL', 16)}${pad(existing.tarballsTotal.bytes, 11)}${pad(measured.tarballsTotal, 11)}${pad(deltaStr(measured.tarballsTotal, existing.tarballsTotal.bytes), 12)}${pad(existing.tarballsTotal.budgetBytes, 11)}${totOk ? 'OK' : 'OVER'}`);
    rows.push('\napps/web/dist assets:', `${pad('Asset', 26)}${pad('Raw (B)', 10)}${pad('Raw Budg', 10)}${pad('Gzip (B)', 10)}${pad('Gzip Δ', 11)}${pad('Gzip Budg', 10)}Status`);
    for (const [file, m] of Object.entries(measured.webDist)) {
      const b = existing.webDist[file];
      const ok = !!b && m.rawBytes <= b.rawBudgetBytes && m.gzipBytes <= b.gzipBudgetBytes;
      if (!ok) failures.push(`webDist ${file}: raw ${m.rawBytes}/${b?.rawBudgetBytes ?? 0} B, gzip ${m.gzipBytes}/${b?.gzipBudgetBytes ?? 0} B (${deltaStr(m.gzipBytes, b?.gzipBytes ?? 0)})`);
      rows.push(`${pad(file, 26)}${pad(m.rawBytes, 10)}${pad(b?.rawBudgetBytes ?? 0, 10)}${pad(m.gzipBytes, 10)}${pad(deltaStr(m.gzipBytes, b?.gzipBytes ?? 0), 11)}${pad(b?.gzipBudgetBytes ?? 0, 10)}${ok ? 'OK' : 'OVER'}`);
    }
    const dTotOk = measured.webDistTotal.rawBytes <= existing.webDistTotal.rawBudgetBytes && measured.webDistTotal.gzipBytes <= existing.webDistTotal.gzipBudgetBytes;
    if (!dTotOk) failures.push(`webDist total: raw ${measured.webDistTotal.rawBytes}/${existing.webDistTotal.rawBudgetBytes} B, gzip ${measured.webDistTotal.gzipBytes}/${existing.webDistTotal.gzipBudgetBytes} B (${deltaStr(measured.webDistTotal.gzipBytes, existing.webDistTotal.gzipBytes)})`);
    rows.push(`${pad('TOTAL', 26)}${pad(measured.webDistTotal.rawBytes, 10)}${pad(existing.webDistTotal.rawBudgetBytes, 10)}${pad(measured.webDistTotal.gzipBytes, 10)}${pad(deltaStr(measured.webDistTotal.gzipBytes, existing.webDistTotal.gzipBytes), 11)}${pad(existing.webDistTotal.gzipBudgetBytes, 10)}${dTotOk ? 'OK' : 'OVER'}`);
    if (!asJson) console.log(rows.join('\n'));
  }
}

if (runBench) {
  const perf = await runMicrobenchmarks();
  report.perf = perf;
  if (existing && !update) {
    const check = (name: string, actual: number, base: number, budget: number, unit: string) => {
      const ok = actual <= budget;
      if (!ok) failures.push(`perf ${name}: ${actual} ${unit} exceeds ceiling ${budget} ${unit} (${deltaStr(actual, base, unit)})`);
      if (!asJson) console.log(`perf ${name.padEnd(22)} actual=${actual} ${unit}  base=${base} ${unit}  delta=${deltaStr(actual, base, unit)}  ceiling=${budget} ${unit}  ${ok ? 'OK' : 'OVER'}`);
    };
    if (!asJson) console.log('\nMicrobenchmarks:');
    check('sandboxNormalCall p95', perf.sandboxNormalCallMs.p95, existing.perf.sandboxNormalCallMs.p95, existing.perf.sandboxNormalCallMs.p95Budget, 'ms');
    check('sandboxLoopKill p95', perf.sandboxLoopKillMs.p95, existing.perf.sandboxLoopKillMs.p95, existing.perf.sandboxLoopKillMs.p95Budget, 'ms');
    check('sandboxNeighbour p95', perf.sandboxNeighbourMs.p95, existing.perf.sandboxNeighbourMs.p95, existing.perf.sandboxNeighbourMs.p95Budget, 'ms');
    check('sandboxBotCall p95', perf.sandboxBotCallMs.p95, existing.perf.sandboxBotCallMs.p95, existing.perf.sandboxBotCallMs.p95Budget, 'ms');
    check('kernelTick p95', perf.kernelTickUs.p95, existing.perf.kernelTickUs.p95, existing.perf.kernelTickUs.p95Budget, 'us');
    check('mctsRollout p95', perf.mctsRolloutMs.p95, existing.perf.mctsRolloutMs.p95, existing.perf.mctsRolloutMs.p95Budget, 'ms');
    check('hearts1000Matches', perf.hearts1000MatchesMs.ms, existing.perf.hearts1000MatchesMs.ms, existing.perf.hearts1000MatchesMs.budgetMs, 'ms');
  }
}

if (update) {
  const commit = execFileSync('git', ['rev-parse', '--short', 'HEAD'], { cwd: root, encoding: 'utf8' }).trim();
  const s = report.size as ReturnType<typeof measureSizes> | undefined;
  const p = report.perf as Awaited<ReturnType<typeof runMicrobenchmarks>> | undefined;
  const shellGz = s ? s.webDist['app.js'].gzipBytes + s.webDist['app.css'].gzipBytes : existing!.a1.shellJsCssGzipBytes;
  const tableGz = tableGzipBytesArg ?? existing?.a1.tableJsCssGzipBytes ?? 257842;
  const tableBudget = tableGzipBytesArg !== undefined
    ? pctBudget(tableGzipBytesArg, sizeHeadroom)
    : existing?.a1.tableJsCssGzipBudgetBytes ?? pctBudget(tableGz, sizeHeadroom);
  if (runSize && tableGzipBytesArg === undefined) {
    warnings.push(
      `a1.tableJsCssGzipBytes was carried over unchanged (${tableGz} B; budget ${tableBudget} B). Pass --table-gzip-bytes <bytes> (measured by checks/A-1.test.ts) to refresh it.`,
    );
  }
  const next: Baseline = {
    commit, sizeHeadroomPct: sizeHeadroom, perfHeadroomMultiplier: perfMult,
    tarballs: s ? Object.fromEntries(Object.entries(s.tarballs).map(([k, bytes]) => [k, { bytes, budgetBytes: pctBudget(bytes, sizeHeadroom) }])) : existing!.tarballs,
    tarballsTotal: s ? { bytes: s.tarballsTotal, budgetBytes: pctBudget(s.tarballsTotal, sizeHeadroom) } : existing!.tarballsTotal,
    webDist: s ? Object.fromEntries(Object.entries(s.webDist).map(([k, v]) => [k, { ...v, rawBudgetBytes: pctBudget(v.rawBytes, sizeHeadroom), gzipBudgetBytes: pctBudget(v.gzipBytes, sizeHeadroom) }])) : existing!.webDist,
    webDistTotal: s ? { ...s.webDistTotal, rawBudgetBytes: pctBudget(s.webDistTotal.rawBytes, sizeHeadroom), gzipBudgetBytes: pctBudget(s.webDistTotal.gzipBytes, sizeHeadroom) } : existing!.webDistTotal,
    a1: {
      shellJsCssGzipBytes: shellGz, shellJsCssGzipBudgetBytes: pctBudget(shellGz, sizeHeadroom),
      tableJsCssGzipBytes: tableGz,
      tableJsCssGzipBudgetBytes: tableBudget,
    },
    perf: p ? {
      sandboxNormalCallMs: { ...p.sandboxNormalCallMs, p95Budget: round(Math.max(p.sandboxNormalCallMs.p95 * perfMult, 10), 1) },
      sandboxLoopKillMs: { ...p.sandboxLoopKillMs, p95Budget: round(Math.max(p.sandboxLoopKillMs.p95 * perfMult, 150), 1) },
      sandboxNeighbourMs: { ...p.sandboxNeighbourMs, p95Budget: round(Math.max(p.sandboxNeighbourMs.p95 * perfMult, 50), 1) },
      sandboxBotCallMs: { ...p.sandboxBotCallMs, p95Budget: round(Math.max(p.sandboxBotCallMs.p95 * perfMult, 1500), 1) },
      kernelTickUs: { ...p.kernelTickUs, p95Budget: round(Math.max(p.kernelTickUs.p95 * perfMult, 5000), 1) },
      mctsRolloutMs: { ...p.mctsRolloutMs, p95Budget: round(Math.max(p.mctsRolloutMs.p95 * perfMult, 250), 1) },
      hearts1000MatchesMs: { ...p.hearts1000MatchesMs, budgetMs: round(Math.min(300_000, Math.max(p.hearts1000MatchesMs.ms * perfMult, 60_000)), 1) },
    } : existing!.perf,
  };
  writeFileSync(baselinePath, formatJson(next));
  if (!asJson) {
    for (const w of warnings) console.warn(`\nWarning: ${w}`);
    console.log(`\nUpdated ${relative(root, baselinePath)}`);
  }
}

if (asJson) console.log(JSON.stringify({ ok: failures.length === 0, failures, ...(warnings.length ? { warnings } : {}), ...report }, null, 2));
else if (failures.length) console.error(`\nSize/perf baseline failed:\n- ${failures.join('\n- ')}`);
else console.log('\nsize/perf baseline ok');
if (failures.length) process.exit(1);
