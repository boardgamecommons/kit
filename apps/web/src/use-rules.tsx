// The written rules, once somebody opens them. They come by themselves a little after the page too, so a connection lost mid-game doesn't
// take them away.
import { useCallback, useEffect, useState } from 'react';

type Rules = typeof import('./rules-kit.ts');
const LATER_MS = 4000;

/** `rules` is null until they have come. `waiting` is what to show in their place: nothing at first, or a way to ask again. */
export function useRules(open: boolean): { rules: Rules | null; waiting: React.ReactNode } {
  const [rules, setRules] = useState<Rules | null>(null);
  const [failed, setFailed] = useState(false);
  const load = useCallback(() => {
    setFailed(false);
    import('./rules-kit.ts').then(setRules, () => setFailed(true));
  }, []);
  useEffect(() => {
    if (rules) return;
    if (open) return load();
    const later = setTimeout(load, LATER_MS);
    return () => clearTimeout(later);
  }, [open, rules, load]);
  return {
    rules,
    waiting: rules || !failed ? null : (
      <div className="card" data-testid="rules-failed">
        <p role="alert">The rules didn’t load.</p>
        <button type="button" className="secondary" onClick={load}>Try again</button>
      </div>
    ),
  };
}
