// The hosted rules sandbox (spike S-1, home ticket 45): the Worker behind the API Worker's SANDBOX binding. It has no
// public route. Each game version's rules run in a Dynamic Worker of their own: no network, no bindings, no clock, no
// randomness, and a CPU limit per call. The Reference host does the same job with QuickJS (@boardgamecommons/sandbox).
//
// workerd enforces no CPU, memory or subrequest limit when it runs locally, so an endless loop, a memory bomb or rules
// that call themselves are contained only on Cloudflare. test/s1/ holds the hostile suite and runs it against a deployed
// copy. Until that run passes, host only games whose code you trust.
import { harness } from './sandbox-harness.ts';

type Limits = { cpuMs: number; subRequests: number };
type Rules = { run(op: string, args: string): Promise<unknown> };
interface WorkerCode {
  compatibilityDate: string;
  mainModule: string;
  modules: Record<string, string>;
  globalOutbound: null;
  env: object;
  limits: Limits;
}
export interface SandboxEnv {
  LOADER: { get(id: string, code: () => Promise<WorkerCode>): { getEntrypoint(name: string, options: { limits: Limits }): Rules } };
  BUNDLES: { get(key: string): Promise<{ text(): Promise<string> } | null> };
}

/** A move's CPU limit when the caller names none, as on the Reference host. */
const MOVE_CPU_MS = 25;
/** The most any call may ask for: setup, bots and admission. */
const MAX_CPU_MS = 1000;
/** Part of every Dynamic Worker's id. Raise it when the harness changes, so no isolate keeps the old one. */
const HARNESS = 1;

const hex = (b: ArrayBuffer) => [...new Uint8Array(b)].map((x) => x.toString(16).padStart(2, '0')).join('');

function refusal(e: unknown, cpuMs: number): string {
  const text = e instanceof Error ? e.message : String(e);
  if (/cpu/i.test(text)) return `The game's rules ran past their ${cpuMs} ms time limit and were stopped.`;
  if (/memory/i.test(text)) return `The game's rules used more than their memory limit and were stopped.`;
  return `The game's rules crashed their sandbox and were stopped.`;
}

export default {
  async fetch(req: Request, env: SandboxEnv): Promise<Response> {
    const { version, rules, op, args, cpuMs: asked } = (await req.json()) as { version?: string; rules?: string; op: string; args: string; cpuMs?: number };
    const cpuMs = Math.min(MAX_CPU_MS, Math.max(1, asked ?? MOVE_CPU_MS));
    const refuse = (error: string) => Response.json({ error }, { status: 422 });

    // The same id must always mean the same code: a published version never changes, and unpublished rules go by digest.
    const id = rules === undefined
      ? `${HARNESS}:version:${version}`
      : `${HARNESS}:sha256:${hex(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(rules)))}`;
    let missing = false;
    const worker = env.LOADER.get(id, async () => {
      const source = rules ?? (await (await env.BUNDLES.get(`bundle/${version}/rules.js`))?.text());
      missing = source === undefined;
      if (source === undefined) throw new Error('missing rules');
      return {
        compatibilityDate: '2026-07-01',
        mainModule: 'main.js',
        modules: harness(source),
        globalOutbound: null,
        env: {},
        limits: { cpuMs: MAX_CPU_MS, subRequests: 0 },
      };
    });

    let answer: unknown;
    try {
      answer = await worker.getEntrypoint('Rules', { limits: { cpuMs, subRequests: 0 } }).run(op, args);
    } catch (e) {
      if (missing) return refuse(`The rules for ${version} are missing.`);
      console.error(`rules ${id} stopped in ${op}: ${e instanceof Error ? e.message : String(e)}`);
      return refuse(refusal(e, cpuMs));
    }
    // The answer comes from the game's own isolate, so nothing about its shape is taken on trust.
    const { value, error } = (typeof answer === 'object' && answer !== null ? answer : {}) as { value?: unknown; error?: unknown };
    if (typeof value === 'string') return Response.json({ value });
    return refuse(typeof error === 'string' ? error : `The game's rules returned ${typeof value} instead of text.`);
  },
};
