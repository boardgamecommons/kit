// What a browser needs to run a game version by itself: `GET /bundle/<version>/local.json` on the game frame's origin.
// The rules and the page come with it, so a table can start; everything else is listed, and each file has its own address.

type Bucket = {
  get(key: string): Promise<{ text(): Promise<string> } | null>;
  list(options: { prefix: string; cursor?: string }): Promise<{ objects: { key: string }[]; truncated: boolean; cursor?: string }>;
};

/** `files` leaves out the rules and the page, which are here in full. */
export type LocalGame = { rules: string; page: { path: string; html: string }; files: string[] };

export const LOCAL_GAME = 'local.json';

/** The files of the generic game UI, which stands in for a version that has none of its own. */
const GENERIC = { page: 'ui/index.html', files: ['ui/main.js'] };

/** Whether some scripts import each other in a circle. A browser can't be given such scripts without a server to load them from. */
function circular(scripts: Map<string, string>): boolean {
  const done = new Set<string>();
  const visit = (path: string, above: string[]): boolean => {
    if (above.includes(path)) return true;
    if (done.has(path)) return false;
    done.add(path);
    return [...(scripts.get(path) ?? '').matchAll(/\b(?:from|import)\s*["'](\.[^"'\n]+)["']/g)]
      .some(([, raw]) => visit(new URL(raw, `http://x/${path}`).pathname.slice(1), [...above, path]));
  };
  return [...scripts.keys()].some((path) => visit(path, []));
}

/** Null when the version's files are not all there, or the game can only run from its host. `generic` reads the generic game UI's page. */
export async function localGame(bucket: Bucket, versionId: string, ui: string | null, generic: () => Promise<string | null>): Promise<LocalGame | null> {
  const root = `bundle/${versionId}/`;
  const files: string[] = [];
  let cursor: string | undefined;
  do {
    const listed = await bucket.list({ prefix: root, ...(cursor ? { cursor } : {}) });
    files.push(...listed.objects.map((o) => o.key.slice(root.length)));
    cursor = listed.truncated ? listed.cursor : undefined;
  } while (cursor);
  const path = ui ?? GENERIC.page;
  const [rules, html] = await Promise.all([
    bucket.get(`${root}rules.js`).then((o) => o?.text() ?? null),
    ui ? bucket.get(root + ui).then((o) => o?.text() ?? null) : generic(),
  ]);
  if (rules === null || html === null) return null;
  const scripts = ui ? files.filter((f) => /^ui\/.*\.js$/.test(f)) : [];
  if (circular(new Map(await Promise.all(scripts.map(async (f) => [f, (await (await bucket.get(root + f))?.text()) ?? ''] as const))))) return null;
  const own = files.filter((f) => /^(ui|assets)\//.test(f) && f !== path);
  return { rules, page: { path, html }, files: ui ? own : [...GENERIC.files, ...own.filter((f) => f.startsWith('assets/'))] };
}
