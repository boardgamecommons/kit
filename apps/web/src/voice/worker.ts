// Changes a voice away from the page, on the player's own device. A recording never leaves it.
// The page starts this only once the player has turned character voices on (changer.ts).
import * as ort from 'onnxruntime-web/wasm';
import { listen, speak } from './convert.ts';
import type { FromWorker, ToWorker } from './changer.ts';
import FILES from './files.json' with { type: 'json' };
import { voiceOf } from './voices.ts';

type Name = keyof typeof FILES;
const NAMES = Object.keys(FILES) as Name[];
const TOTAL = NAMES.reduce((n, name) => n + FILES[name].bytes, 0);
const CACHE = 'bgc-voice';

const scope = self as unknown as { postMessage(m: FromWorker, move?: Transferable[]): void; onmessage: ((e: MessageEvent<ToWorker>) => void) | null };
const say = (m: FromWorker, move: Transferable[] = []) => scope.postMessage(m, move);

/** The hash is in the kept address, so a changed file is fetched again and an old one is never mistaken for it. */
const keptAs = (name: Name) => new URL(`${name}?${FILES[name].sha256.slice(0, 16)}`, self.location.href).href;

async function right(name: Name, data: Uint8Array<ArrayBuffer>): Promise<boolean> {
  const hash = new Uint8Array(await crypto.subtle.digest('SHA-256', data));
  return Array.from(hash, (b) => b.toString(16).padStart(2, '0')).join('') === FILES[name].sha256;
}

// No store (a private window, or a full disk) means the files are fetched each time, which is only when the player asks.
const openStore = () => caches.open(CACHE).catch(() => null);

async function kept(store: Cache | null, name: Name): Promise<Uint8Array<ArrayBuffer> | null> {
  const res = await store?.match(keptAs(name));
  if (!res) return null;
  const data = new Uint8Array(await res.arrayBuffer());
  if (await right(name, data)) return data;
  await store?.delete(keptAs(name));
  return null;
}

async function download(store: Cache | null, name: Name, onBytes: (n: number) => void): Promise<Uint8Array<ArrayBuffer>> {
  const res = await fetch(keptAs(name), { cache: 'no-store' }); // kept below, so the browser needn't keep a second copy
  if (!res.ok || !res.body) throw new Error(`${name}: ${res.status}`);
  const data = new Uint8Array(FILES[name].bytes);
  const reader = res.body.getReader();
  let at = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    if (at + value.length > data.length) throw new Error(`${name}: too long`);
    data.set(value, at);
    at += value.length;
    onBytes(at);
  }
  if (at !== data.length || !(await right(name, data))) throw new Error(`${name}: not the right file`);
  await store?.put(keptAs(name), new Response(data)).catch(() => undefined);
  return data;
}

async function open(fetchMissing: boolean) {
  const store = await openStore();
  const got = {} as Record<Name, Uint8Array<ArrayBuffer>>;
  let before = 0;
  for (const name of NAMES) {
    const have = await kept(store, name);
    if (!have && !fetchMissing) return null;
    got[name] = have ?? (await download(store, name, (n) => say({ t: 'progress', share: (before + n) / TOTAL })));
    before += FILES[name].bytes;
    if (fetchMissing) say({ t: 'progress', share: before / TOTAL });
  }
  // What an earlier version kept.
  const now = new Set(NAMES.map(keptAs));
  for (const old of (await store?.keys()) ?? []) if (!now.has(old.url)) await store?.delete(old);

  ort.env.wasm.wasmBinary = got['engine.wasm'];
  ort.env.wasm.numThreads = 1; // more need cross-origin isolation, which a page with game frames can't have
  // Unpack the 8-bit weights once, not on every step: five times faster.
  const session = (name: Name) => ort.InferenceSession.create(got[name], { executionProviders: ['wasm'], extra: { session: { disable_quant_qdq: '1' } } });
  return { content: await session('content.onnx'), dit: await session('dit.onnx'), vocoder: await session('vocoder.onnx') };
}

let sessions: Awaited<ReturnType<typeof open>> = null;
let line: Promise<unknown> = Promise.resolve();
scope.onmessage = ({ data }) => {
  line = line.then(async () => {
    if (data.t === 'open') {
      try {
        sessions = await open(data.download);
        say(sessions ? { t: 'ready' } : { t: 'missing' });
      } catch (e) {
        say({ t: 'failed', error: String(e) });
      }
      return;
    }
    try {
      if (!sessions) throw new Error('not open');
      const pcm = await speak(ort, sessions, await listen(ort, sessions.content, data.pcm), voiceOf(data.figure));
      say({ t: 'changed', id: data.id, pcm }, [pcm.buffer]);
    } catch (e) {
      say({ t: 'changed', id: data.id, error: String(e) });
    }
  });
};
