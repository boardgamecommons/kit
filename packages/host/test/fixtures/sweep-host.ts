// The hosted host with a clock the test sets, and a sweep it can kill: the Catalog's alarm runs when asked, and dies as a
// Durable Object does when Cloudflare stops it, right after a room has answered `dieAfter`.
import host, { Catalog as RealCatalog, type Env } from '../../src/api.ts';

export { Admission, MatchRoom, TelemetryEntrypoint } from '../../src/api.ts';

const realNow = Date.now.bind(Date);
let ahead = 0;
Date.now = () => realNow() + ahead;

export class Catalog extends RealCatalog {
  private dieAfter: string | null = null;

  protected async room(...args: Parameters<RealCatalog['room']>) {
    const answer = await super.room(...args);
    if (args[1] !== this.dieAfter) return answer;
    (this.ctx as unknown as { abort(reason: string): void }).abort('killed');
    return new Promise<never>(() => {});
  }

  async fetch(req: Request): Promise<Response> {
    const url = new URL(req.url);
    if (url.pathname !== '/test/alarm') return super.fetch(req);
    ahead = Number(url.searchParams.get('ahead'));
    this.dieAfter = url.searchParams.get('dieAfter');
    await this.alarm();
    return Response.json({ next: (await this.ctx.storage.getAlarm())! - Date.now() });
  }
}

export default {
  fetch(req: Request, env: Env): Promise<Response> {
    if (new URL(req.url).pathname !== '/test/alarm') return host.fetch(req, env);
    return env.CATALOG.get(env.CATALOG.idFromName('catalog')).fetch(req).catch((e: Error) => Response.json({ error: e.message }, { status: 500 }));
  },
};
