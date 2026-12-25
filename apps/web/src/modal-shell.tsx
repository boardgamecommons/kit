// Keeps the shell's header out of reach while a full-screen drawer or summary covers the table.
import { createContext, useCallback, useContext, useLayoutEffect, useMemo, useRef, useState, type ReactNode, type RefObject } from 'react';

interface ModalShellController {
  setModalActive: (id: string, active: boolean) => void;
}

const ModalShellContext = createContext<ModalShellController | null>(null);

/**
 * Coordinates shell-level modal isolation (WCAG 2.2 SC 2.4.3 / G59): sets `inert` and `aria-hidden="true"` on
 * `<header className="top">` while an overlay modal is open, clears them synchronously on close, and restores focus
 * to the trigger when `restoreFocus` is true.
 */
export function useModalIsolation({
  id,
  active,
  restoreFocus = false,
  returnFocusTo,
}: {
  id: string;
  active: boolean;
  restoreFocus?: boolean;
  returnFocusTo?: RefObject<HTMLElement | null>;
}) {
  const controller = useContext(ModalShellContext);
  const wasActiveRef = useRef(false);

  useLayoutEffect(() => {
    if (active) {
      wasActiveRef.current = true;
      controller?.setModalActive(id, true);
      return () => {
        controller?.setModalActive(id, false);
      };
    }
    controller?.setModalActive(id, false);
    if (wasActiveRef.current) {
      wasActiveRef.current = false;
      if (restoreFocus) returnFocusTo?.current?.focus();
    }
  }, [controller, id, active, restoreFocus, returnFocusTo]);
}

/** The page's header and content, with the header out of reach while a modal inside the content is open. */
export function ModalShell({ header, banner, below, children }: { header: ReactNode; /** Whether this is the page's own header. */ banner: boolean; below?: ReactNode; children: ReactNode }) {
  const headerRef = useRef<HTMLElement>(null);
  const activeIdsRef = useRef<Set<string>>(new Set());
  const [modalActive, setModalActiveState] = useState(false);

  const setModalActive = useCallback((id: string, active: boolean) => {
    const ids = activeIdsRef.current;
    if (active) ids.add(id);
    else ids.delete(id);
    const next = ids.size > 0;
    const headerEl = headerRef.current;
    if (headerEl) {
      headerEl.inert = next;
      if (next) headerEl.setAttribute('aria-hidden', 'true');
      else headerEl.removeAttribute('aria-hidden');
    }
    setModalActiveState(next);
  }, []);

  const controller = useMemo<ModalShellController>(() => ({ setModalActive }), [setModalActive]);

  return (
    <ModalShellContext.Provider value={controller}>
      <header ref={headerRef} className="top" role={banner ? undefined : 'group'} aria-label={banner ? undefined : 'Settings and help'} inert={modalActive} aria-hidden={modalActive || undefined}>
        {header}
      </header>
      {below && <div inert={modalActive}>{below}</div>}
      {children}
    </ModalShellContext.Provider>
  );
}
