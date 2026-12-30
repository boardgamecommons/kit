// The hosted host's frame Worker (ticket 58): a game version's ui/ and assets/ from R2, on a hostname of its own.
// The CSP lets the frame talk only to its parent shell, and CORS headers let a game load its own art into WebGL,
// so games need no data: URIs. A game with no UI of its own gets the shell's generic game UI from this Worker's assets.
import { LOCAL_GAME, localGame } from '@boardgamecommons/runtime/local';

type Fetcher = { fetch(input: string | Request, init?: RequestInit): Promise<Response> };
interface Env {
  CATALOG: { idFromName(name: string): unknown; get(id: unknown): Fetcher };
  BUNDLES: Omit<Parameters<typeof localGame>[0], 'get'> & { get(key: string): Promise<{ text(): Promise<string>; arrayBuffer(): Promise<ArrayBuffer> } | null> };
  ASSETS: Fetcher;
  SHELL_URL: string;
  FRAMES_URL: string;
}

const TYPES: Record<string, string> = {
  html: 'text/html; charset=utf-8', js: 'text/javascript; charset=utf-8', css: 'text/css; charset=utf-8', json: 'application/json',
  svg: 'image/svg+xml', png: 'image/png', jpg: 'image/jpeg', jpeg: 'image/jpeg', webp: 'image/webp', gif: 'image/gif',
  mp3: 'audio/mpeg', ogg: 'audio/ogg', wav: 'audio/wav', woff2: 'font/woff2', woff: 'font/woff', txt: 'text/plain; charset=utf-8',
};
const typeOf = (path: string) => TYPES[path.split('.').at(-1)!.toLowerCase()] ?? 'application/octet-stream';

function parseUrl(raw: string): URL | null {
  try {
    return new URL(raw);
  } catch (e) {
    if (e instanceof TypeError) return null;
    throw e;
  }
}

function decodeUri(value: string): string | null {
  try {
    return decodeURIComponent(value);
  } catch (e) {
    if (e instanceof URIError) return null;
    throw e;
  }
}

export default {
  async fetch(req: Request, env: Env): Promise<Response> {
    const self = env.FRAMES_URL;
    const headers = {
      'content-security-policy': `sandbox allow-scripts; default-src 'none'; script-src ${self}; style-src ${self} 'unsafe-inline'; img-src ${self} data:; media-src ${self}; connect-src 'none'; frame-ancestors ${env.SHELL_URL}`,
      'x-content-type-options': 'nosniff',
      'access-control-allow-origin': '*',
    };
    const text = (status: number, body: string) => new Response(body, { status, headers: { ...headers, 'content-type': 'text/plain; charset=utf-8' } });
    const url = parseUrl(req.url);
    if (!url) return text(400, 'Bad request');
    const m = url.pathname.match(/^\/bundle\/([^/]+)\/((?:ui|assets)\/.+|local\.json)$/);
    if (!m || req.method !== 'GET') return text(404, 'Not found');
    const versionId = decodeUri(m[1]);
    const rel = decodeUri(m[2]);
    if (versionId === null || rel === null) return text(400, 'Bad request');
    if (rel.includes('\\') || rel.includes('\0') || rel.split(/[\\/]/).some((s) => s === '.' || s === '..')) {
      return text(404, 'Not found');
    }
    const catalog = env.CATALOG.get(env.CATALOG.idFromName('catalog'));
    const v = (await (await catalog.fetch(`http://catalog/internal/version?${new URLSearchParams({ id: versionId })}`)).json()) as { ui: string | null; revoked: string | null } | null;
    if (!v) return text(404, 'Not found');
    if (v.revoked) return text(410, 'This game version was withdrawn.');
    if (rel === LOCAL_GAME) {
      const game = await localGame(env.BUNDLES, versionId, v.ui, async () => {
        const page = await env.ASSETS.fetch(new Request(new URL('/generic-game/index.html', url)));
        return page.ok ? page.text() : null;
      });
      if (!game) return text(404, 'Not found');
      return new Response(JSON.stringify(game), { headers: { ...headers, 'content-type': TYPES.json, 'cache-control': v.ui ? 'public, max-age=31536000, immutable' : 'no-cache' } });
    }
    if (!v.ui && rel.startsWith('ui/')) {
      // The generic UI changes with the shell, so it is not cached for good.
      const encodedRel = rel.slice(3).split('/').map(encodeURIComponent).join('/');
      const assetUrl = new URL(`/generic-game/${encodedRel}`, url);
      if (assetUrl.origin !== url.origin || !assetUrl.pathname.startsWith('/generic-game/')) {
        return text(404, 'Not found');
      }
      const generic = await env.ASSETS.fetch(new Request(assetUrl));
      if (!generic.ok) return text(404, 'Not found');
      return new Response(generic.body, { headers: { ...headers, 'content-type': typeOf(rel), 'cache-control': 'no-cache' } });
    }
    const o = await env.BUNDLES.get(`bundle/${versionId}/${rel}`);
    if (!o) return text(404, 'Not found');
    return new Response(await o.arrayBuffer(), { headers: { ...headers, 'content-type': typeOf(rel), 'cache-control': 'public, max-age=31536000, immutable' } });
  },
};
