// The live badge beside Turn Phases in the rules.

/** Derives a live Turn Phases badge when a match is in progress, or undefined outside/after a match. */
export function liveTurnPhaseBadge(frame: { outcome?: unknown; view?: unknown } | null | undefined): string | undefined {
  if (!frame || frame.outcome) return undefined;
  const rawPhase =
    frame.view && typeof frame.view === 'object' && 'phase' in frame.view
      ? (frame.view as { phase?: unknown }).phase
      : undefined;
  if (typeof rawPhase === 'string') {
    const trimmed = rawPhase.trim();
    if (trimmed && trimmed.toLowerCase() !== 'over') {
      const label = trimmed.replace(/[-_]+/g, ' ').replace(/\b\w/g, (c) => c.toUpperCase());
      return `In play · ${label}`;
    }
  }
  return 'In play';
}
