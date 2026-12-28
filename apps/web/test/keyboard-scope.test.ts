// Unit tests for the shared global keyboard-shortcut scope guard (WCAG 2.2 SC 2.1.1, SC 2.4.3).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { isSpaceKey, shouldIgnoreGlobalShortcut, type GlobalShortcutEvent } from '../src/keyboard-scope.ts';

interface FakeElement {
  matches: (selector: string) => boolean;
  closest: (selector: string) => FakeElement | null;
}

function fakeElement(matchedSelectors: readonly string[], ancestorSelectors: readonly string[] = []): FakeElement {
  const split = (selector: string) => selector.split(',').map((s) => s.trim());
  const el: FakeElement = {
    matches: (selector) => split(selector).some((part) => matchedSelectors.includes(part)),
    closest: (selector) => {
      const parts = split(selector);
      return parts.some((part) => matchedSelectors.includes(part) || ancestorSelectors.includes(part)) ? el : null;
    },
  };
  return el;
}

function keyEvent(overrides: Partial<GlobalShortcutEvent> = {}): GlobalShortcutEvent {
  return {
    defaultPrevented: false,
    metaKey: false,
    ctrlKey: false,
    altKey: false,
    key: 'ArrowRight',
    code: 'ArrowRight',
    target: null,
    ...overrides,
  };
}

const emptyRoot = { querySelector: () => null };

test('isSpaceKey recognises both key=" " and code="Space"', () => {
  assert.equal(isSpaceKey({ key: ' ', code: '' }), true);
  assert.equal(isSpaceKey({ key: '', code: 'Space' }), true);
  assert.equal(isSpaceKey({ key: 'ArrowRight', code: 'ArrowRight' }), false);
});

test('ignores events that are already defaultPrevented or use modifier keys', () => {
  assert.equal(shouldIgnoreGlobalShortcut(keyEvent({ defaultPrevented: true }), { root: emptyRoot }), true);
  assert.equal(shouldIgnoreGlobalShortcut(keyEvent({ metaKey: true }), { root: emptyRoot }), true);
  assert.equal(shouldIgnoreGlobalShortcut(keyEvent({ ctrlKey: true }), { root: emptyRoot }), true);
  assert.equal(shouldIgnoreGlobalShortcut(keyEvent({ altKey: true }), { root: emptyRoot }), true);
});

test('ignores events when a modal or DOM overlay is open', () => {
  assert.equal(shouldIgnoreGlobalShortcut(keyEvent({ key: 'ArrowRight' }), { modalOpen: true, root: emptyRoot }), true);
  assert.equal(shouldIgnoreGlobalShortcut(keyEvent({ key: ' ', code: 'Space' }), { modalOpen: true, root: emptyRoot }), true);
  assert.equal(shouldIgnoreGlobalShortcut(keyEvent({ key: 'Escape' }), { modalOpen: true, root: emptyRoot }), true);

  const openDialogRoot = {
    querySelector: (selector: string) => (selector.includes('dialog[open]') ? ({} as Element) : null),
  };
  assert.equal(shouldIgnoreGlobalShortcut(keyEvent({ key: 'Home' }), { root: openDialogRoot }), true);
});

test('ignores events targeting #table-drawer, ARIA composite widgets, or .log-list[tabindex="0"]', () => {
  for (const region of ['#table-drawer', '[role="tablist"]', '[role="tab"]', '[role="listbox"]', '[role="menu"]', '.log-list[tabindex="0"]']) {
    const inside = fakeElement([], [region]) as unknown as EventTarget;
    for (const key of [' ', 'ArrowLeft', 'ArrowRight', 'Home', 'End', 'Escape']) {
      assert.equal(
        shouldIgnoreGlobalShortcut(keyEvent({ key, code: key === ' ' ? 'Space' : key, target: inside }), { root: emptyRoot }),
        true,
        `${key} inside ${region} should be ignored`,
      );
    }
  }
});

test('preserves exemptions for text inputs, contenteditable, range sliders, and Space on buttons/links/summary', () => {
  const textInput = fakeElement(['input:not([type="range"])']) as unknown as EventTarget;
  assert.equal(shouldIgnoreGlobalShortcut(keyEvent({ key: 'ArrowLeft', target: textInput }), { root: emptyRoot }), true);

  const editableChild = fakeElement([], ['[contenteditable="true"]']) as unknown as EventTarget;
  assert.equal(shouldIgnoreGlobalShortcut(keyEvent({ key: ' ', code: 'Space', target: editableChild }), { root: emptyRoot }), true);

  // Range slider allows Space (play/pause) but owns arrow/Home/End keys.
  const range = fakeElement(['input[type="range"]']) as unknown as EventTarget;
  assert.equal(shouldIgnoreGlobalShortcut(keyEvent({ key: ' ', code: 'Space', target: range }), { root: emptyRoot }), false);
  assert.equal(shouldIgnoreGlobalShortcut(keyEvent({ key: 'ArrowRight', target: range }), { root: emptyRoot }), true);
  assert.equal(shouldIgnoreGlobalShortcut(keyEvent({ key: 'Home', target: range }), { root: emptyRoot }), true);

  // Outside the drawer, buttons/links/summary own Space while allowing board-level replay arrow/Home/End shortcuts.
  for (const control of ['button', 'a', 'summary']) {
    const el = fakeElement([control]) as unknown as EventTarget;
    assert.equal(shouldIgnoreGlobalShortcut(keyEvent({ key: ' ', code: 'Space', target: el }), { root: emptyRoot }), true);
    assert.equal(shouldIgnoreGlobalShortcut(keyEvent({ key: 'ArrowRight', target: el }), { root: emptyRoot }), false);
    assert.equal(shouldIgnoreGlobalShortcut(keyEvent({ key: 'Home', target: el }), { root: emptyRoot }), false);
    assert.equal(shouldIgnoreGlobalShortcut(keyEvent({ key: 'End', target: el }), { root: emptyRoot }), false);
  }
});

test('resolves text node targets via parentElement and allows board-level keys when unblocked', () => {
  const textInsideDrawer = { parentElement: fakeElement([], ['#table-drawer']) } as unknown as EventTarget;
  assert.equal(shouldIgnoreGlobalShortcut(keyEvent({ key: 'ArrowLeft', target: textInsideDrawer }), { root: emptyRoot }), true);

  const stage = fakeElement(['div']) as unknown as EventTarget;
  for (const key of [' ', 'ArrowLeft', 'ArrowRight', 'Home', 'End', 'Escape']) {
    assert.equal(
      shouldIgnoreGlobalShortcut(keyEvent({ key, code: key === ' ' ? 'Space' : key, target: stage }), { root: emptyRoot }),
      false,
      `${key} on board stage should pass through`,
    );
  }
  assert.equal(shouldIgnoreGlobalShortcut(keyEvent({ key: 'ArrowRight', target: null }), { root: emptyRoot }), false);
});
