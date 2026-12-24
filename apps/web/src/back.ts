// A phone's Back closes the panel that covers the table, before it leaves the table.
import { useEffect, useRef } from 'react';

const covered = () => Boolean((history.state as { bgcPanel?: true } | null)?.bgcPanel);

/** While `open`, one Back calls `close`. Closing it any other way takes the extra step out of the history again. */
export function useBackCloses(open: boolean, close: () => void): void {
  const latest = useRef(close);
  latest.current = close;
  useEffect(() => {
    if (!open) return;
    // The page's own state is kept, for a router that reads it.
    if (!covered()) history.pushState({ ...(history.state as object | null), bgcPanel: true }, '');
    const onBack = () => !covered() && latest.current();
    window.addEventListener('popstate', onBack);
    return () => {
      window.removeEventListener('popstate', onBack);
      // Following a link in the panel has already moved on.
      if (covered()) history.back();
    };
  }, [open]);
}
