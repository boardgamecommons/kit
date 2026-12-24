// The hosted host, with a clock a test can move on.
import host from '../../src/api.ts';
export * from '../../src/api.ts';

const now = Date.now;
let ahead = 0;
Date.now = () => now() + ahead;

export default {
  async fetch(req: Request, env: Parameters<typeof host.fetch>[1]): Promise<Response> {
    const days = new URL(req.url).searchParams.get('later');
    if (days === null) return host.fetch(req, env);
    ahead += Number(days) * 86_400_000;
    return new Response('later');
  },
};
