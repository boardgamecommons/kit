// What the Reference host (stack.ts) and its backups (backup.ts) share, so both open the same data folder the same way.
import { join, resolve } from 'node:path';

export async function loadLocalDep<T>(pkg: string, load: () => Promise<T>): Promise<T> {
  try {
    return await load();
  } catch (e) {
    const code = (e as NodeJS.ErrnoException)?.code;
    if (code === 'ERR_MODULE_NOT_FOUND' || code === 'MODULE_NOT_FOUND') {
      throw new Error(`The local Reference host requires the optional package "${pkg}". Install it (e.g. npm install ${pkg}) to run it.`, { cause: e });
    }
    throw e;
  }
}

const scripts = new Map<string, Promise<string>>();
/** A Worker script from src/worker/, which ships in the npm package too. */
export function bundleWorker(build: typeof import('esbuild').build, entry: 'index.ts' | 'restore.ts'): Promise<string> {
  let script = scripts.get(entry);
  if (!script) {
    script = build({
      entryPoints: [resolve(import.meta.dirname, '../src/worker', entry)],
      bundle: true,
      write: false,
      format: 'esm',
      platform: 'browser',
      target: 'es2022',
      external: ['cloudflare:workers'],
      logLevel: 'silent',
    }).then((r) => r.outputFiles[0].text);
    scripts.set(entry, script);
  }
  return script;
}

export const COMPATIBILITY_DATE = '2026-07-01';
export const catalogFile = (dataDir: string) => join(dataDir, 'catalog.sqlite');
/** Miniflare keeps each room in a SQLite file of its own here, named by its object id, with every alarm in metadata.sqlite. */
export const roomsDir = (dataDir: string) => join(dataDir, 'do', '-MatchRoom');
export const roomStorage = (dataDir: string) => ({ durableObjects: { ROOMS: { className: 'MatchRoom', useSQLite: true } }, durableObjectsPersist: join(dataDir, 'do') });
export const bundleStorage = (dataDir: string) => ({ r2Buckets: ['BUNDLES'], r2Persist: join(dataDir, 'r2') });
