// Shared focus-retention and status helpers for shell controls (WCAG 2.2 SC 2.4.3, 2.4.7, 4.1.3).
import { useCallback, useLayoutEffect, useRef, type KeyboardEvent, type MouseEvent, type RefObject } from 'react';

export interface AriaDisabledButtonProps {
  'aria-disabled'?: 'true';
  onClick: (event: MouseEvent<HTMLButtonElement>) => void;
  onKeyDown?: (event: KeyboardEvent<HTMLButtonElement>) => void;
}

/**
 * Keeps a boundary or temporarily unavailable `<button>` focusable with `aria-disabled="true"` instead of
 * native `disabled`, while blocking mouse clicks, programmatic clicks, and Enter/Space activation.
 */
export function ariaDisabledButton(
  disabled: boolean,
  onClick?: (event: MouseEvent<HTMLButtonElement>) => void,
): AriaDisabledButtonProps {
  return {
    'aria-disabled': disabled ? 'true' : undefined,
    onClick: (event) => {
      if (disabled) {
        event.preventDefault();
        event.stopPropagation();
        return;
      }
      onClick?.(event);
    },
    onKeyDown: disabled
      ? (event) => {
          if (event.key === 'Enter' || event.key === ' ') {
            event.preventDefault();
            event.stopPropagation();
          }
        }
      : undefined,
  };
}

/**
 * Captures the focused element inside an `inert` region before `inert` is applied and restores focus to it
 * once `inert` clears, provided focus has not moved to another interactive control.
 */
export function useInertFocusGuard(inert: boolean, containerRef: RefObject<HTMLElement | null>) {
  const savedRef = useRef<HTMLElement | null>(null);
  const wasInertRef = useRef(false);

  const capture = useCallback(() => {
    const active = document.activeElement;
    if (active instanceof HTMLElement && containerRef.current?.contains(active)) {
      savedRef.current = active;
    } else {
      savedRef.current = null;
    }
  }, [containerRef]);

  useLayoutEffect(() => {
    if (inert) {
      wasInertRef.current = true;
      return;
    }
    if (!wasInertRef.current) return;
    wasInertRef.current = false;
    const target = savedRef.current;
    savedRef.current = null;
    if (!target || !target.isConnected) return;
    if (containerRef.current && !containerRef.current.contains(target)) return;
    if (target.closest('[inert]')) return;
    const current = document.activeElement;
    if (current && current !== document.body && current !== document.documentElement) return;
    target.focus({ preventScroll: true });
  }, [inert, containerRef]);

  return capture;
}

/** Attributes for a persistent polite live region that announces status updates without moving focus. */
export function politeStatusProps(): {
  role: 'status';
  'aria-live': 'polite';
  'aria-atomic': 'true';
} {
  return {
    role: 'status',
    'aria-live': 'polite',
    'aria-atomic': 'true',
  };
}
