// Shared keyboard-shortcut scope guard (WCAG 2.2 SC 2.1.1, SC 2.4.3).
// Prevents global window keydown listeners from hijacking keys handled by
// modals/overlays, drawer controls, ARIA composite widgets, scrollable regions,
// or interactive form controls.

export interface GlobalShortcutScopeOptions {
  /** True when any modal or inert-triggering overlay is open (e.g. overlayDrawer, summaryOpen, toolsOpen, settingsOpen). */
  modalOpen?: boolean;
  /** Optional document/root for DOM overlay checks (`details.settings[open], dialog[open]`). Defaults to global `document`. */
  root?: Pick<Document, 'querySelector'> | null;
}

const DOM_OVERLAY_SELECTOR = 'details.settings[open], dialog[open]';
const TEXT_INPUT_SELECTOR = 'input:not([type="range"]), textarea, select, [contenteditable=""], [contenteditable="true"]';
const CONTENTEDITABLE_SELECTOR = '[contenteditable=""], [contenteditable="true"]';
const CONTAINED_REGION_SELECTOR = '#table-drawer, [role="tablist"], [role="tab"], [role="listbox"], [role="menu"], .log-list[tabindex="0"]';
const SPACE_CONTROL_SELECTOR = 'button, a, summary';
const RANGE_SELECTOR = 'input[type="range"]';

type MinimalElement = {
  matches: (selector: string) => boolean;
  closest: (selector: string) => unknown;
};

export type GlobalShortcutEvent = Pick<
  KeyboardEvent,
  'defaultPrevented' | 'metaKey' | 'ctrlKey' | 'altKey' | 'key' | 'code' | 'target'
>;

function isMinimalElement(value: unknown): value is MinimalElement {
  return (
    Boolean(value) &&
    typeof value === 'object' &&
    'matches' in (value as object) &&
    typeof (value as MinimalElement).matches === 'function' &&
    'closest' in (value as object) &&
    typeof (value as MinimalElement).closest === 'function'
  );
}

function resolveTargetElement(target: EventTarget | null): MinimalElement | null {
  if (isMinimalElement(target)) return target;
  if (target && typeof target === 'object' && 'parentElement' in target) {
    const parent = (target as { parentElement?: unknown }).parentElement;
    if (isMinimalElement(parent)) return parent;
  }
  return null;
}

export function isSpaceKey(event: Pick<KeyboardEvent, 'key' | 'code'>): boolean {
  return event.key === ' ' || event.code === 'Space';
}

/**
 * Returns true when a global window shortcut listener must ignore `event`.
 */
export function shouldIgnoreGlobalShortcut(
  event: GlobalShortcutEvent,
  options: GlobalShortcutScopeOptions = {},
): boolean {
  if (event.defaultPrevented) return true;
  if (event.metaKey || event.ctrlKey || event.altKey) return true;
  if (options.modalOpen) return true;

  const queryRoot = options.root !== undefined ? options.root : (typeof document !== 'undefined' ? document : null);
  if (queryRoot?.querySelector(DOM_OVERLAY_SELECTOR)) return true;

  const target = resolveTargetElement(event.target);
  if (!target) return false;

  if (target.matches(TEXT_INPUT_SELECTOR) || target.closest(CONTENTEDITABLE_SELECTOR)) return true;
  if (target.closest(CONTAINED_REGION_SELECTOR)) return true;

  if (isSpaceKey(event)) {
    return Boolean(target.closest(SPACE_CONTROL_SELECTOR));
  }

  if (target.matches(RANGE_SELECTOR)) return true;

  return false;
}
