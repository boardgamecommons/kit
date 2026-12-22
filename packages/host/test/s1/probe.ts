// A public door to the rules sandbox for spike S-1, so run.ts can attack a deployed copy. Deploy it only for the
// run, and delete it after: it runs whatever rules its token holder sends. The real sandbox has no public route.
import sandbox, { type SandboxEnv } from '../../src/sandbox.ts';

export default {
  async fetch(req: Request, env: SandboxEnv & { PROBE_TOKEN?: string }): Promise<Response> {
    if (!env.PROBE_TOKEN || req.headers.get('authorization') !== `Bearer ${env.PROBE_TOKEN}`) return new Response('Forbidden', { status: 403 });
    return sandbox.fetch(req, env);
  },
};
