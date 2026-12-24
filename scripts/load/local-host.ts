// The hosted host's own API Worker on this machine, storing its rooms on disk, and what it uses while it runs.
import { execFileSync } from 'node:child_process';
import { mkdtempSync, readdirSync, rmSync, statSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { Miniflare, Response as MfResponse } from 'miniflare';
import { workerModules } from '../../packages/host/test/worker.ts';
import { Host, type Access } from './client.ts';

/** Stands in for the service that writes voice notes out. A real one takes a second or two. */
const writeOut = async () => {
  await new Promise((done) => setTimeout(done, 1500));
  return new MfResponse(JSON.stringify({ seconds: 5, words: ['that', 'was', 'a', 'lovely', 'trick'].map((text, i) => ({ text, from: i, to: i + 0.6 })) }));
};

export async function localHost() {
  const dir = mkdtempSync(join(tmpdir(), 'bgc-load-'));
  const adminSecret = 'local-load';
  const mf = new Miniflare({
    host: '127.0.0.1',
    port: 0,
    name: 'bgc-host-api',
    ...(await workerModules('src/api.ts')),
    compatibilityDate: '2026-07-01',
    compatibilityFlags: ['nodejs_compat'],
    durableObjects: { CATALOG: { className: 'Catalog', useSQLite: true }, ROOMS: { className: 'MatchRoom', useSQLite: true } },
    durableObjectsPersist: join(dir, 'do'),
    r2Buckets: ['BUNDLES'],
    r2Persist: join(dir, 'r2'),
    bindings: { SHELL_URL: 'https://play.test', FRAMES_URL: 'https://frames.test', ADMIN_SECRET: adminSecret },
    serviceBindings: { TELEMETRY: { name: 'bgc-host-api', entrypoint: 'TelemetryEntrypoint' }, ASSETS: async () => new MfResponse('shell'), TRANSCRIBE: writeOut },
  });
  const clear = () => rmSync(dir, { recursive: true, force: true, maxRetries: 5 });
  // Miniflare stops workerd when this process is told to stop, and exits before any `finally`.
  process.once('exit', clear);
  const close = async () => {
    await mf.dispose();
    clear();
  };
  try {
    const host = new Host(String(await mf.ready), { adminSecret });
    await host.signIn('load');
    return { host, close, memory: () => memoryOf('workerd'), roomFiles: () => roomFiles(dir) };
  } catch (e) {
    await close();
    throw e;
  }
}

/** The host a spike runs against: the address given, or a new one on this machine. Secrets come from the environment, so
 * they stay out of the shell's history: BGC_TOKEN (a Designer's), ADMIN_SECRET, and BGC_COOKIE for a site behind a door. */
export async function openHost(address: string | undefined, name: string) {
  if (!address) return { ...(await localHost()), local: true };
  const url = new URL(address);
  const local = ['localhost', '127.0.0.1', '[::1]'].includes(url.hostname);
  if (url.protocol !== 'https:' && !local) throw new Error('Use an https address: this sends a Designer token.');
  const { BGC_TOKEN: token, ADMIN_SECRET: adminSecret, BGC_COOKIE: cookie } = process.env;
  const access: Access = { token, adminSecret, cookie };
  const host = new Host(url.origin, access);
  await host.signIn(name);
  return { host, local, close: async () => {} };
}

/** Resident bytes of this process's children of that name. */
function memoryOf(name: string): number {
  const rows = execFileSync('ps', ['-A', '-o', 'ppid=,rss=,comm='], { encoding: 'utf8' }).split('\n').map((l) => l.trim().split(/\s+/));
  const mine = rows.filter(([ppid, , command]) => Number(ppid) === process.pid && command?.includes(name));
  if (!mine.length) throw new Error(`no ${name} process to measure`);
  return mine.reduce((sum, [, rss]) => sum + Number(rss) * 1024, 0);
}

/** Bytes of each room's database, its write-ahead log included. */
function roomFiles(dir: string): number[] {
  const rooms = join(dir, 'do', 'bgc-host-api-MatchRoom');
  const sizes = new Map<string, number>();
  for (const file of readdirSync(rooms)) {
    const room = /^([0-9a-f]{64})\.sqlite/.exec(file)?.[1];
    if (room) sizes.set(room, (sizes.get(room) ?? 0) + statSync(join(rooms, file)).size);
  }
  return [...sizes.values()];
}
