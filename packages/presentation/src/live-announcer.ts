// Persistent polite live-region announcer (WCAG 2.2 SC 4.1.3 / Technique ARIA22).
// Mounts a single empty role="status" container on initial load so assistive technology
// tracks updates reliably without remounting nodes or moving keyboard focus.
import {
  createContext,
  createElement,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
  type CSSProperties,
  type ReactNode,
} from 'react';

export interface AnnounceOptions {
  /** Delay before committing the message, for high-frequency inputs (e.g. 300-500ms). */
  debounceMs?: number;
}

export interface LiveAnnouncerSchedulers {
  setTimeout?: (callback: () => void, delayMs: number) => unknown;
  clearTimeout?: (handle: unknown) => void;
  scheduleFrame?: (callback: () => void) => unknown;
  cancelFrame?: (handle: unknown) => void;
}

export interface LiveAnnouncerController {
  announce: (message: string, options?: AnnounceOptions) => void;
  clear: () => void;
  getMessage: () => string;
  subscribe: (listener: (message: string) => void) => () => void;
  dispose: () => void;
}

export interface LiveAnnouncerContextValue {
  announce: (message: string, options?: AnnounceOptions) => void;
  clear: () => void;
  message: string;
}

const VISUALLY_HIDDEN_STYLE: CSSProperties = {
  position: 'fixed',
  width: '1px',
  height: '1px',
  padding: 0,
  margin: '-1px',
  overflow: 'hidden',
  clip: 'rect(0, 0, 0, 0)',
  clipPath: 'inset(50%)',
  whiteSpace: 'nowrap',
  border: 0,
};

function defaultScheduleFrame(callback: () => void): unknown {
  if (typeof requestAnimationFrame === 'function') {
    return requestAnimationFrame(() => callback());
  }
  return globalThis.setTimeout(callback, 16);
}

function defaultCancelFrame(handle: unknown): void {
  if (typeof cancelAnimationFrame === 'function' && typeof handle === 'number') {
    cancelAnimationFrame(handle);
    return;
  }
  globalThis.clearTimeout(handle as ReturnType<typeof setTimeout>);
}

/**
 * Pure state controller for a persistent polite live region.
 * Supports optional debouncing and re-announcing identical consecutive messages by
 * clearing and re-inserting text on the next animation frame.
 */
export function createLiveAnnouncerController(
  schedulers: LiveAnnouncerSchedulers = {},
): LiveAnnouncerController {
  const scheduleTimeout =
    schedulers.setTimeout ??
    ((cb: () => void, ms: number) => globalThis.setTimeout(cb, ms));
  const cancelTimeout =
    schedulers.clearTimeout ??
    ((handle: unknown) => globalThis.clearTimeout(handle as ReturnType<typeof setTimeout>));
  const scheduleFrame = schedulers.scheduleFrame ?? defaultScheduleFrame;
  const cancelFrame = schedulers.cancelFrame ?? defaultCancelFrame;

  let currentMessage = '';
  let debounceHandle: unknown = null;
  let frameHandle: unknown = null;
  let disposed = false;
  const listeners = new Set<(message: string) => void>();

  const emit = (next: string) => {
    currentMessage = next;
    for (const listener of listeners) {
      listener(currentMessage);
    }
  };

  const cancelPending = () => {
    if (debounceHandle !== null) {
      cancelTimeout(debounceHandle);
      debounceHandle = null;
    }
    if (frameHandle !== null) {
      cancelFrame(frameHandle);
      frameHandle = null;
    }
  };

  const commit = (text: string) => {
    if (disposed) return;
    if (currentMessage === text) {
      // Clear first and restore on the next animation frame so screen readers speak repeated messages.
      emit('');
      frameHandle = scheduleFrame(() => {
        frameHandle = null;
        if (!disposed) emit(text);
      });
      return;
    }
    emit(text);
  };

  const announce = (rawMessage: string, options?: AnnounceOptions) => {
    if (disposed) return;
    const text = rawMessage.trim();
    if (!text) return;
    cancelPending();
    const debounceMs = options?.debounceMs ?? 0;
    if (debounceMs > 0) {
      debounceHandle = scheduleTimeout(() => {
        debounceHandle = null;
        commit(text);
      }, debounceMs);
      return;
    }
    commit(text);
  };

  const clear = () => {
    if (disposed) return;
    cancelPending();
    if (currentMessage !== '') emit('');
  };

  const subscribe = (listener: (message: string) => void) => {
    listeners.add(listener);
    return () => {
      listeners.delete(listener);
    };
  };

  const dispose = () => {
    disposed = true;
    cancelPending();
    listeners.clear();
  };

  return {
    announce,
    clear,
    getMessage: () => currentMessage,
    subscribe,
    dispose,
  };
}

const NOOP_CONTEXT: LiveAnnouncerContextValue = {
  announce: () => {},
  clear: () => {},
  message: '',
};

const LiveAnnouncerContext = createContext<LiveAnnouncerContextValue>(NOOP_CONTEXT);

/** `of` tells two regions on one page apart. */
export function LiveAnnouncer({ message = '', of = 'polite' }: { message?: string; of?: string }) {
  return createElement(
    'div',
    {
      role: 'status',
      'aria-live': 'polite',
      'aria-atomic': 'true',
      'data-live-announcer': of,
      style: VISUALLY_HIDDEN_STYLE,
    },
    message,
  );
}

export function LiveAnnouncerProvider({ children }: { children?: ReactNode }) {
  const controllerRef = useRef<LiveAnnouncerController | null>(null);
  const [message, setMessage] = useState('');

  const getController = useCallback(() => {
    if (!controllerRef.current) {
      controllerRef.current = createLiveAnnouncerController();
    }
    return controllerRef.current;
  }, []);

  useEffect(() => {
    const controller = getController();
    setMessage(controller.getMessage());
    const unsubscribe = controller.subscribe(setMessage);
    return () => {
      unsubscribe();
      controller.dispose();
      controllerRef.current = null;
    };
  }, [getController]);

  const announce = useCallback(
    (nextMessage: string, options?: AnnounceOptions) => {
      getController().announce(nextMessage, options);
    },
    [getController],
  );

  const clear = useCallback(() => {
    controllerRef.current?.clear();
  }, []);

  const value = useMemo<LiveAnnouncerContextValue>(
    () => ({ announce, clear, message }),
    [announce, clear, message],
  );

  return createElement(
    LiveAnnouncerContext.Provider,
    { value },
    children,
    createElement(LiveAnnouncer, { message }),
  );
}

export function useLiveAnnouncer(): LiveAnnouncerContextValue {
  return useContext(LiveAnnouncerContext);
}
