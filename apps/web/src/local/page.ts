// The two pages a table on this device runs, both `srcdoc` documents in a sandbox with no origin of its own, so a game's
// code never runs as the site: the game's own page, and one that holds the rules worker. The site's Content-Security-Policy
// applies to them too, so their scripts carry this page's nonce; the policy here is stricter, and lets nothing out.
import { INIT } from '@boardgamecommons/core';
import type { LocalGame } from './games.ts';
import { gameFile } from './games.ts';
import { REALM } from './realm.ts';

export const SANDBOX = 'allow-scripts';
const FILES = 'bgc-local-files';
const RULES = 'bgc-local-rules';

const nonce = () => document.querySelector<HTMLScriptElement>('script[nonce]')?.nonce ?? '';
const policy = (rest: string) => `<meta http-equiv="content-security-policy" content="default-src 'none'; script-src 'nonce-${nonce()}'; ${rest}">`;
const script = (code: string) => `<script nonce="${nonce()}">${code.replace(/<(?=\/script|!--)/gi, '\\x3c')}</script>`;
const inScript = (value: unknown) => JSON.stringify(value).replaceAll('<', '\\u003c').replaceAll('\u2028', '\\u2028').replaceAll('\u2029', '\\u2029');

// Runs in the game's page. It asks the shell for files as the game wants them, and puts them where the game's own
// relative addresses point: scripts and their imports, stylesheets, pictures and sounds. The shell's first message waits until the
// game's scripts have run, as it does when the page comes from a host.
// On the private file port a string asks for a file. Null tells the shell that the sandbox has received keyboard focus.
const LOADER = String.raw`((game) => {
  const known = new Set(game.files);
  const TYPES = { js: 'text/javascript', css: 'text/css', svg: 'image/svg+xml', png: 'image/png', jpg: 'image/jpeg', jpeg: 'image/jpeg', webp: 'image/webp', gif: 'image/gif', mp3: 'audio/mpeg', ogg: 'audio/ogg', wav: 'audio/wav' };
  const typeOf = (path) => TYPES[path.split('.').at(-1).toLowerCase()] ?? 'application/octet-stream';
  const waiting = new Map();
  const files = new Map();
  let port, init, entered = false, connect;
  const connected = new Promise((done) => (connect = done));
  addEventListener('message', (e) => {
    if (e.source !== parent) return;
    if (e.data?.t === '${FILES}' && !port) {
      e.stopImmediatePropagation();
      port = e.ports[0];
      addEventListener('focus', () => port.postMessage(null));
      port.onmessage = ({ data: { path, data } }) => waiting.get(path)?.(data);
      connect();
    } else if (e.data?.t === '${INIT}' && !entered) {
      e.stopImmediatePropagation();
      init = e;
    }
  });
  const file = (path) => {
    if (!files.has(path)) files.set(path, new Promise((done) => {
      waiting.set(path, done);
      connected.then(() => port.postMessage(path));
    }));
    return files.get(path);
  };
  const HOME = 'https://game.invalid/';
  /** The game file an address means, read from 'from', or null. */
  const find = (raw, from = game.page) => {
    let url;
    try { url = new URL(raw, HOME + from); } catch { return null; }
    if (!/^https?:$/.test(url.protocol) || (url.origin + '/' !== HOME && url.origin !== new URL(document.baseURI).origin)) return null;
    const path = decodeURIComponent(url.pathname.slice(1));
    return known.has(path) ? path : null;
  };
  const urls = new Map();
  const loaded = new Map();
  const urlOf = (path) => {
    if (!urls.has(path)) urls.set(path, file(path).then((data) => {
      const url = URL.createObjectURL(new Blob([data], { type: typeOf(path) }));
      loaded.set(path, url);
      return url;
    }));
    return urls.get(path);
  };

  // Scripts: each import becomes the address of a copy made here.
  const modules = new Map();
  const moduleOf = (path) => {
    if (!modules.has(path)) modules.set(path, (async () => {
      let code = await file(path);
      code = code.replace(/\bimport\(\s*(["'])([^"'\n]+)\1\s*\)/g, (all, q, raw) => {
        const dep = raw.startsWith('.') && find(raw, path);
        return dep ? 'globalThis.__bgcImport(' + JSON.stringify(dep) + ')' : all;
      });
      const STATIC = /(\bfrom|\bimport)(\s*)(["'])(\.[^"'\n]+)\3/g;
      const deps = new Map();
      for (const [, , , , raw] of code.matchAll(STATIC)) {
        const dep = find(raw, path);
        if (dep) deps.set(raw, moduleOf(dep));
      }
      for (const [raw, url] of deps) deps.set(raw, await url);
      code = code.replace(STATIC, (all, word, gap, q, raw) => (deps.has(raw) ? word + gap + q + deps.get(raw) + q : all));
      return URL.createObjectURL(new Blob([code], { type: 'text/javascript' }));
    })());
    return modules.get(path);
  };
  Object.defineProperty(globalThis, '__bgcImport', { value: (path) => moduleOf(path).then((url) => import(url)) });

  // Text with url(...) in it: a stylesheet, or an element's own style.
  const withUrls = (text, from, set) => {
    let now = text;
    for (const [, , raw] of text.matchAll(/url\(\s*(["']?)([^"')]+)\1\s*\)/g)) {
      const path = find(raw, from);
      if (path) urlOf(path).then((url) => set((now = now.replaceAll(raw, url))));
    }
  };

  // Pictures and sounds, however the game sets them.
  const wanted = new WeakMap();
  const pending = new WeakMap();
  const point = (el, raw, set) => {
    const path = find(String(raw));
    wanted.set(el, path);
    pending.delete(el);
    if (!path) return set(raw);
    if (loaded.has(path)) return set(loaded.get(path));
    pending.set(el, urlOf(path).then((url) => { if (wanted.get(el) === path) set(url); }));
  };
  for (const proto of [HTMLImageElement.prototype, HTMLMediaElement.prototype, HTMLSourceElement.prototype]) {
    const src = Object.getOwnPropertyDescriptor(proto, 'src');
    Object.defineProperty(proto, 'src', { ...src, set(raw) { point(this, raw, (url) => src.set.call(this, url)); } });
  }
  const decode = HTMLImageElement.prototype.decode;
  HTMLImageElement.prototype.decode = function () {
    const wait = pending.get(this);
    return wait ? wait.then(() => decode.call(this)) : decode.call(this);
  };
  const points = (el, name) => (name === 'src' && (el instanceof HTMLImageElement || el instanceof HTMLMediaElement || el instanceof HTMLSourceElement)) || (/^(xlink:)?href$/.test(name) && el instanceof SVGImageElement);
  const { setAttribute, setAttributeNS } = Element.prototype;
  Element.prototype.setAttribute = function (name, value) {
    if (points(this, name)) point(this, value, (url) => setAttribute.call(this, name, url));
    else setAttribute.call(this, name, value);
  };
  Element.prototype.setAttributeNS = function (ns, name, value) {
    if (points(this, name)) point(this, value, (url) => setAttributeNS.call(this, ns, name, url));
    else setAttributeNS.call(this, ns, name, value);
  };
  const check = (el) => {
    for (const name of ['src', 'href', 'xlink:href']) if (points(el, name) && el.hasAttribute(name) && find(el.getAttribute(name))) el.setAttribute(name, el.getAttribute(name));
    const style = el.getAttribute('style');
    if (style?.includes('url(')) withUrls(style, game.page, (text) => setAttribute.call(el, 'style', text));
  };
  new MutationObserver((list) => {
    for (const m of list) {
      if (m.type === 'attributes') check(m.target);
      else for (const n of m.addedNodes) if (n instanceof Element) [n, ...n.querySelectorAll('img,image,audio,video,source,[style]')].forEach(check);
    }
  }).observe(document, { subtree: true, childList: true, attributes: true, attributeFilter: ['style'] });

  const start = async () => {
    await Promise.all(game.styles.map(async (path) => {
      const style = document.head.appendChild(document.createElement('style'));
      style.textContent = await file(path);
      withUrls(style.textContent, path, (text) => (style.textContent = text));
    }));
    for (const { path, module } of game.scripts) {
      if (module) await import(await moduleOf(path));
      else {
        const el = document.createElement('script');
        el.nonce = game.nonce;
        el.textContent = await file(path);
        document.body.append(el);
      }
    }
    // A script that waits for these would have run before them on a page from a host.
    document.dispatchEvent(new Event('DOMContentLoaded', { bubbles: true }));
    dispatchEvent(new Event('load'));
    entered = true;
    // Firefox makes no event whose source is another origin's window, and Chromium does not deliver a stopped event again.
    if (init) dispatchEvent(Object.defineProperty(new MessageEvent('message', { data: init.data, ports: [...init.ports] }), 'source', { value: parent }));
  };
  addEventListener('load', () => start().catch((e) => console.error(e)), { once: true });
})`;

/** The game's page, ready for an iframe's `srcdoc`. Its files come through `serveFiles`. */
export function gamePage(game: LocalGame): string {
  const doc = new DOMParser().parseFromString(game.page.html, 'text/html');
  const dir = `https://game.invalid/${game.page.path}`;
  const own = (raw: string | null) => {
    if (!raw) return null;
    const path = decodeURIComponent(new URL(raw, dir).pathname.slice(1));
    return game.files.includes(path) ? path : null;
  };
  const styles: string[] = [];
  const scripts: { path: string; module: boolean }[] = [];
  for (const el of doc.querySelectorAll('link[rel~=stylesheet], link[rel=modulepreload], link[rel=preload], script, base')) {
    const path = own(el.getAttribute('src') ?? el.getAttribute('href'));
    if (path && el.localName === 'script') scripts.push({ path, module: el.getAttribute('type') === 'module' });
    else if (path && el.matches('[rel~=stylesheet]')) styles.push(path);
    el.remove(); // a script written in the page itself never ran: the host's policy refuses those too
  }
  doc.head.insertAdjacentHTML('afterbegin', policy("style-src 'unsafe-inline'; img-src data: blob:; media-src data: blob:; font-src data:"));
  const html = doc.documentElement.outerHTML;
  const loader = script(`${LOADER}(${inScript({ files: game.files, page: game.page.path, styles, scripts, nonce: nonce() })})`);
  const at = html.indexOf('</head>');
  return `<!doctype html>${html.slice(0, at)}${loader}${html.slice(at)}`;
}

/** Answers the page's requests for files. Call it when the iframe has loaded, before the shell's own first message. */
export function serveFiles(frame: Window, opening: Promise<LocalGame | undefined>, onError: (e: Error) => void, onFocus?: () => void): void {
  const { port1, port2 } = new MessageChannel();
  port1.onmessage = async ({ data: path }: MessageEvent<string | null>) => {
    if (path === null) return onFocus?.();
    try {
      const game = await opening;
      if (game?.files.includes(path)) port1.postMessage({ path, data: await gameFile(game, path) });
    } catch {
      onError(new Error('Could not load part of this game. Check your connection, then reload.'));
    }
  };
  frame.postMessage({ t: FILES }, '*', [port2]);
}

// `serve` answers calls to the rules. It keeps its own hold on the port, because the realm takes the browser's names away.
const KEEPER = String.raw`((realm, nonce) => {
  const serve = (port) => {
    port.onmessage = ({ data: { id, op, args } }) => {
      let answer;
      try { answer = { id, value: globalThis.__bgc(op, args) }; }
      catch (e) { answer = { id, error: String(e?.message ?? e) }; }
      port.postMessage(answer);
    };
  };
  addEventListener('message', (e) => {
    if (e.source !== parent || e.data?.t !== '${RULES}') return;
    const code = realm + '\n' + e.data.rules + '\n';
    const [port] = e.ports;
    try {
      // The port arrives once the rules have loaded.
      const worker = new Worker(URL.createObjectURL(new Blob(['addEventListener("message", (e) => (' + serve + ')(e.ports[0]), { once: true });\n' + code], { type: 'text/javascript' })));
      worker.postMessage(null, [port]);
    } catch {
      // No worker for a page without an origin: the rules run in this page, which holds nothing else.
      const el = document.createElement('script');
      el.nonce = nonce;
      el.textContent = code;
      document.head.append(el);
      serve(port);
    }
  });
})`;

/** Opens a hidden page that runs one game's rules in a worker, and returns the port they answer on. */
export function openRules(rules: string): { port: MessagePort; close(): void } {
  const { port1, port2 } = new MessageChannel();
  const frame = document.createElement('iframe');
  frame.setAttribute('sandbox', SANDBOX);
  frame.title = 'Game rules';
  frame.hidden = true;
  frame.srcdoc = `<!doctype html>${policy("worker-src blob:")}${script(`${KEEPER}(${inScript(REALM)}, ${inScript(nonce())})`)}`;
  frame.onload = () => frame.contentWindow?.postMessage({ t: RULES, rules }, '*', [port2]);
  // In a shadow root, where no other frame on the page can find it: it holds the whole game.
  const holder = document.createElement('div');
  holder.attachShadow({ mode: 'open' }).append(frame);
  document.body.append(holder);
  return { port: port1, close: () => (port1.close(), holder.remove()) };
}
