// The API Worker on a bad day: its first engine gets no memory, and storage fails the first three times a table asks
// for its rules. Tests only.
import { MatchRoom as Room } from '../../src/api.ts';

export { Admission, Catalog, TelemetryEntrypoint, default } from '../../src/api.ts';

let engines = 0;
WebAssembly.Memory = new Proxy(WebAssembly.Memory, {
  construct(target, args: [WebAssembly.MemoryDescriptor]) {
    if (engines++ === 0) throw new RangeError('no memory for an engine');
    return new target(...args);
  },
});

let failures = 3;

export class MatchRoom extends Room {
  constructor(...[ctx, env]: ConstructorParameters<typeof Room>) {
    const get: typeof env.BUNDLES.get = async (key) => {
      if (failures-- > 0) throw new Error('storage is down');
      return env.BUNDLES.get(key);
    };
    super(ctx, { ...env, BUNDLES: { ...env.BUNDLES, get } });
  }
}
