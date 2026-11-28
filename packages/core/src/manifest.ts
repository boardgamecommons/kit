// PRD C-7: the licence and AI-disclosure fields of bgc.json. `bgc push` (readManifest) and the
// runtime's POST /api/v1/publish both call this, so both refuse with the same words.
// shortcut: the id list is a short allow-list, not the whole SPDX registry; add an id here when a creator needs one.
const IDS = new Set([
  'MIT', 'Apache-2.0', 'BSD-2-Clause', 'BSD-3-Clause', 'ISC', 'MPL-2.0', 'GPL-3.0-only', 'GPL-3.0-or-later', 'AGPL-3.0-only',
  'LGPL-3.0-only', 'MIT-0', 'CC0-1.0', 'CC-BY-4.0', 'CC-BY-SA-4.0', 'OFL-1.1', 'Unlicense',
]); // no NC or ND licences: a hosted catalogue can't honour them [R04], ADR 0006 (c)
const ID_SHAPE = /^[A-Za-z0-9][A-Za-z0-9.-]*$/;
export const AI_KINDS = ['art', 'audio', 'text', 'code'] as const;
export const AI_LEVELS = ['none', 'assisted', 'generated'] as const;

/** null when `text` is a valid SPDX expression from the allow-list; otherwise the reason it is not. */
function spdxProblem(text: string): string | null {
  const tokens = text.match(/\(|\)|[^\s()]+/g) ?? [];
  let i = 0;
  const fail = (why: string) => { throw new Error(why); };
  const id = () => {
    const t = tokens[i++];
    if (t === undefined) fail('the expression ends where a licence id is expected');
    if (!IDS.has(t) && !/^LicenseRef-[A-Za-z0-9.-]+$/.test(t)) fail(`"${t}" is not a licence id Board Game Commons knows (use an SPDX id such as MIT or CC-BY-4.0, or LicenseRef-<name>)`);
  };
  const term = () => {
    if (tokens[i] === '(') {
      i++;
      expr();
      if (tokens[i++] !== ')') fail('a "(" is not closed');
      return;
    }
    id();
    if (tokens[i] === 'WITH') {
      i++;
      const ex = tokens[i++];
      if (!ex || !ID_SHAPE.test(ex)) fail('WITH must be followed by an exception id');
    }
  };
  const expr = () => {
    term();
    while (tokens[i] === 'AND' || tokens[i] === 'OR') { i++; term(); }
  };
  try {
    if (!tokens.length) fail('it is empty');
    expr();
    if (i < tokens.length) fail(`"${tokens[i]}" is not expected here`);
    return null;
  } catch (e) {
    return (e as Error).message;
  }
}

/** The first plain-English problem with the manifest's licence and ai fields, or null when they are valid. */
export function manifestProblem(m: any): string | null {
  const where = 'bgc.json:';
  const lic = m?.licence;
  if (!lic || typeof lic !== 'object' || Array.isArray(lic)) return `${where} "licence" is required: {"code": "<SPDX expression>", "assets": "<SPDX expression>"}, such as {"code": "MIT", "assets": "CC-BY-4.0"}.`;
  for (const k of ['code', 'assets']) {
    if (typeof lic[k] !== 'string' || !lic[k].trim()) return `${where} "licence.${k}" is required: an SPDX expression such as ${k === 'code' ? 'MIT' : 'CC-BY-4.0'}.`;
    const why = spdxProblem(lic[k]);
    if (why) return `${where} "licence.${k}" is "${lic[k]}", which is not a valid SPDX expression: ${why}.`;
  }
  const ai = m?.ai;
  if (!ai || typeof ai !== 'object' || Array.isArray(ai)) return `${where} "ai" is required: say how much AI made the ${AI_KINDS.join(', ')}, each as ${AI_LEVELS.join(', ')}.`;
  for (const k of AI_KINDS) {
    if (ai[k] === undefined) return `${where} "ai.${k}" is required: ${AI_LEVELS.join(', ')}.`;
    if (!(AI_LEVELS as readonly unknown[]).includes(ai[k])) return `${where} "ai.${k}" is ${JSON.stringify(ai[k])}, but it must be one of ${AI_LEVELS.join(', ')}.`;
  }
  return null;
}
