// One pool slot: a worker thread with its own QuickJS engine and warm realms.
import { parentPort, workerData } from 'node:worker_threads';
import { newQuickJSWASMModuleFromVariant } from 'quickjs-emscripten-core';
import variant from '@jitl/quickjs-wasmfile-release-sync';
import { createRealms, type FaultCode, type Limits, type RealmCall } from './realm.ts';

export type Call = RealmCall & { id: number };
export type Reply = { id: number; digests: string[] } & ({ ok: true; value: string } | { ok: false; code: FaultCode; message: string });

const QuickJS = await newQuickJSWASMModuleFromVariant(
  // The package's types resolve to its CJS shape under nodenext; at runtime the default export is the variant.
  variant as unknown as Parameters<typeof newQuickJSWASMModuleFromVariant>[0],
);

// The limit is this thread's CPU time, not the wall clock: on a busy host a descheduled slot isn't the game's fault.
let from = process.threadCpuUsage();
let allowed = 0;
let stopped = false;
const realms = createRealms(QuickJS, workerData as Limits, {
  start(ms) {
    from = process.threadCpuUsage();
    allowed = ms * 1000;
    stopped = false;
  },
  spent: () => stopped,
  interrupt() {
    const used = process.threadCpuUsage(from);
    return (stopped = used.user + used.system > allowed);
  },
}, { maxRealms: 4 });

parentPort!.on('message', ({ id, ...call }: Call) => {
  const { outcome, healthy } = realms.run(call);
  parentPort!.postMessage({ id, digests: realms.digests(), ...outcome } satisfies Reply);
  if (!healthy) process.exit(1);
});
// Warm the slot (first-call compile and allocation), so a respawned slot meets the 25 ms move limit at once.
realms.run({ digest: '', bundle: 'globalThis.__bgc = () => "warm";', op: 'warm', argsJson: '{}', cpuMs: 1000, fresh: true });
parentPort!.postMessage('ready');
