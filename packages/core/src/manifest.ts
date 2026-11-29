export const AI_KINDS = ['art', 'audio', 'text', 'code'] as const;
export const AI_LEVELS = ['none', 'assisted', 'generated'] as const;

/** The first plain-English problem with the manifest's AI disclosure, or null when it is valid. */
export function manifestProblem(m: any): string | null {
  const where = 'bgc.json:';
  const ai = m?.ai;
  if (!ai || typeof ai !== 'object' || Array.isArray(ai)) return `${where} "ai" is required: say how much AI made the ${AI_KINDS.join(', ')}, each as ${AI_LEVELS.join(', ')}.`;
  for (const k of AI_KINDS) {
    if (ai[k] === undefined) return `${where} "ai.${k}" is required: ${AI_LEVELS.join(', ')}.`;
    if (!(AI_LEVELS as readonly unknown[]).includes(ai[k])) return `${where} "ai.${k}" is ${JSON.stringify(ai[k])}, but it must be one of ${AI_LEVELS.join(', ')}.`;
  }
  return null;
}
