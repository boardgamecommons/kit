// The API Worker with storage that fails the first three times a table asks for its rules. Tests only.
import { MatchRoom as Room } from '../../src/api.ts';

export { Admission, Catalog, TelemetryEntrypoint, default } from '../../src/api.ts';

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
