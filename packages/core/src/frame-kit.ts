// Design tokens (PRD §9) shared by the shell and every game frame, so both read as one system.
// The shell imports TOKENS_CSS into its stylesheet; a game frame calls useTokens() once.
// Colours meet 4.5:1 against their paired surface in both themes; every colour is paired with a shape.

export const TOKENS_CSS = `:root {
  color-scheme: light dark;
  --bf-font: system-ui, -apple-system, "Segoe UI", Roboto, sans-serif;
  --bf-text-sm: 0.875rem; --bf-text: 1rem; --bf-text-lg: 1.25rem; --bf-text-xl: 1.5rem;
  --bf-space-1: 4px; --bf-space-2: 8px; --bf-space-3: 12px; --bf-space-4: 16px; --bf-space-6: 24px;
  --bf-radius: 10px; --bf-target: 44px;
  --bf-motion: 150ms; --bf-ease: cubic-bezier(.2,.7,.2,1);
  --bf-bg: #f6f4ef; --bf-surface: #ffffff; --bf-ink: #1d1b18; --bf-ink-soft: #55504a; --bf-line: #c9c2b6;
  --bf-accent: #1f5fa8; --bf-on-accent: #ffffff; --bf-focus: #b4500f;
  --bf-legal: #1d6b3a; --bf-legal-bg: #e3f3e8; --bf-danger: #a3221b; --bf-danger-bg: #fbe7e5;
  --bf-seat-0: #1f5fa8; --bf-seat-1: #a3221b; --bf-seat-2: #1d6b3a; --bf-seat-3: #6b3fa0;
  --bf-red-suit: #b0201a; --bf-black-suit: #1d1b18;
}
@media (prefers-color-scheme: dark) { :root {
  --bf-bg: #16181b; --bf-surface: #22252a; --bf-ink: #f1eee8; --bf-ink-soft: #b9b3aa; --bf-line: #4a4f57;
  --bf-accent: #7fb0ec; --bf-on-accent: #0d1a2b; --bf-focus: #f0a35e;
  --bf-legal: #7fd29b; --bf-legal-bg: #1c3325; --bf-danger: #f2918a; --bf-danger-bg: #3a1f1d;
  --bf-seat-0: #7fb0ec; --bf-seat-1: #f2918a; --bf-seat-2: #7fd29b; --bf-seat-3: #c5a3ee;
  --bf-red-suit: #f2918a; --bf-black-suit: #f1eee8;
} }
@media (prefers-reduced-motion: reduce) { :root { --bf-motion: 0ms; } }
:root[data-motion="2x"] { --bf-motion: 75ms; }
:root[data-motion="off"] { --bf-motion: 0ms; }
`;

/** Shapes that pair with --bf-seat-N, so a seat never depends on colour alone. */
export const SEAT_SHAPES = ['●', '■', '▲', '◆'] as const;

/** Adds the tokens to a game frame's document. Call once at start-up. */
export function useTokens(doc: Document = document): void {
  const style = doc.createElement('style');
  style.textContent = TOKENS_CSS;
  doc.head.prepend(style);
}
