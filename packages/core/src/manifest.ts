export const AI_KINDS = ['art', 'audio', 'text', 'code'] as const;
export const AI_LEVELS = ['none', 'assisted', 'generated'] as const;

// The licences a hosted game and its assets may carry (ADR 0006 (c), ticket 64): the Kit's code licences, a new game's
// MIT default, and the inbound asset list (CC0, every CC BY and CC BY-SA variant including NC and ND, OFL, public domain).
// shortcut: single SPDX ids only, no expressions such as "MIT OR Apache-2.0"; widen when a game needs one.
const LICENCE = /^(Apache-2\.0|MIT|MIT-0|CC0-1\.0|OFL-1\.1|LicenseRef-public-domain|CC-BY(-NC)?(-ND|-SA)?-\d\.\d)$/;
export const licenceAllowed = (spdx: unknown): boolean => typeof spdx === 'string' && LICENCE.test(spdx);

/** Why a hosted publish refuses `m`'s declared licences, or null. `licence` is the game's; `assetLicences` its assets'. */
export function licenceProblem(m: any): string | null {
  const where = 'bgc.json:';
  if (!licenceAllowed(m?.licence)) return `${where} "licence" is ${JSON.stringify(m?.licence ?? null)}; a hosted game needs one SPDX id from ADR 0006 (c), such as "MIT" or "CC-BY-4.0".`;
  if (!Array.isArray(m.assetLicences) || !m.assetLicences.length) return `${where} "assetLicences" must list the SPDX licence of every asset, such as ["CC0-1.0"].`;
  const bad = m.assetLicences.find((l: unknown) => !licenceAllowed(l));
  if (bad !== undefined) return `${where} the asset licence ${JSON.stringify(bad)} is outside ADR 0006 (c): use CC0-1.0, a CC-BY or CC-BY-SA licence, OFL-1.1 or LicenseRef-public-domain.`;
  return null;
}

/** The first plain-English problem with the manifest's AI disclosure or bot tiers, or null when they are valid. */
export function manifestProblem(m: any): string | null {
  const where = 'bgc.json:';
  const ai = m?.ai;
  if (!ai || typeof ai !== 'object' || Array.isArray(ai)) return `${where} "ai" is required: say how much AI made the ${AI_KINDS.join(', ')}, each as ${AI_LEVELS.join(', ')}.`;
  for (const k of AI_KINDS) {
    if (ai[k] === undefined) return `${where} "ai.${k}" is required: ${AI_LEVELS.join(', ')}.`;
    if (!(AI_LEVELS as readonly unknown[]).includes(ai[k])) return `${where} "ai.${k}" is ${JSON.stringify(ai[k])}, but it must be one of ${AI_LEVELS.join(', ')}.`;
  }
  if (m.botDifficulty !== undefined && typeof m.botDifficulty !== 'boolean') return `${where} "botDifficulty" must be true or false: say true when the game's bots play easy, normal and hard differently.`;
  return null;
}
