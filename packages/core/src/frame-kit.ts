// Design tokens (PRD §9) shared by the shell and every game frame, so both read as one system.
// The shell imports TOKENS_CSS into its stylesheet; a game frame calls useTokens() once.
// Colours meet 4.5:1 against their paired surface in both themes; every colour is paired with a shape.

// High Contrast (ADR 0005 (a)3): black and white surfaces, solid lines, darker or lighter inks. It follows the OS
// (prefers-contrast: more) unless a game's Display menu sets data-contrast on the root to "more" or "standard".
const HC_LIGHT = `--bgc-bg: #ffffff; --bgc-surface: #ffffff; --bgc-ink: #000000; --bgc-ink-soft: #1d1b18; --bgc-line: #000000;
  --bgc-accent: #0b3d91; --bgc-on-accent: #ffffff; --bgc-focus: #9a3a00;
  --bgc-legal: #0b4d24; --bgc-legal-bg: #ffffff; --bgc-danger: #7d0f0a; --bgc-danger-bg: #ffffff;
  --bgc-seat-0: #0b3d91; --bgc-seat-1: #7d0f0a; --bgc-seat-2: #0b4d24; --bgc-seat-3: #4a1f80;
  --bgc-red-suit: #8f0f0a; --bgc-black-suit: #000000;`;
const HC_DARK = `--bgc-bg: #000000; --bgc-surface: #000000; --bgc-ink: #ffffff; --bgc-ink-soft: #e6e6e6; --bgc-line: #ffffff;
  --bgc-accent: #9cc8ff; --bgc-on-accent: #000000; --bgc-focus: #ffb35c;
  --bgc-legal: #9ff0b8; --bgc-legal-bg: #000000; --bgc-danger: #ffaaa3; --bgc-danger-bg: #000000;
  --bgc-seat-0: #9cc8ff; --bgc-seat-1: #ffaaa3; --bgc-seat-2: #9ff0b8; --bgc-seat-3: #dcc2ff;
  --bgc-red-suit: #ffaaa3; --bgc-black-suit: #ffffff;`;
const highContrast = (root: string) => `${root} { ${HC_LIGHT} } @media (prefers-color-scheme: dark) { ${root} { ${HC_DARK} } }`;

export const TOKENS_CSS = `:root {
  color-scheme: light dark;
  --bgc-font: system-ui, -apple-system, "Segoe UI", Roboto, sans-serif;
  --bgc-text-sm: 0.875rem; --bgc-text: 1rem; --bgc-text-lg: 1.25rem; --bgc-text-xl: 1.5rem;
  --bgc-space-1: 4px; --bgc-space-2: 8px; --bgc-space-3: 12px; --bgc-space-4: 16px; --bgc-space-6: 24px;
  --bgc-radius: 10px; --bgc-target: 44px;
  --bgc-motion: 150ms; --bgc-ease: cubic-bezier(.2,.7,.2,1);
  --bgc-bg: #f6f4ef; --bgc-surface: #ffffff; --bgc-ink: #1d1b18; --bgc-ink-soft: #55504a; --bgc-line: #c9c2b6;
  --bgc-accent: #1f5fa8; --bgc-on-accent: #ffffff; --bgc-focus: #b4500f;
  --bgc-legal: #1d6b3a; --bgc-legal-bg: #e3f3e8; --bgc-danger: #a3221b; --bgc-danger-bg: #fbe7e5;
  --bgc-seat-0: #1f5fa8; --bgc-seat-1: #a3221b; --bgc-seat-2: #1d6b3a; --bgc-seat-3: #6b3fa0;
  --bgc-red-suit: #b0201a; --bgc-black-suit: #1d1b18;
}
@media (prefers-color-scheme: dark) { :root {
  --bgc-bg: #16181b; --bgc-surface: #22252a; --bgc-ink: #f1eee8; --bgc-ink-soft: #b9b3aa; --bgc-line: #4a4f57;
  --bgc-accent: #7fb0ec; --bgc-on-accent: #0d1a2b; --bgc-focus: #f0a35e;
  --bgc-legal: #7fd29b; --bgc-legal-bg: #1c3325; --bgc-danger: #f2918a; --bgc-danger-bg: #3a1f1d;
  --bgc-seat-0: #7fb0ec; --bgc-seat-1: #f2918a; --bgc-seat-2: #7fd29b; --bgc-seat-3: #c5a3ee;
  --bgc-red-suit: #f2918a; --bgc-black-suit: #f1eee8;
} }
${highContrast(':root[data-contrast="more"]')}
@media (prefers-contrast: more) { ${highContrast(':root:not([data-contrast="standard"])')} }
@media (prefers-reduced-motion: reduce) { :root { --bgc-motion: 0ms; } }
:root[data-motion="2x"] { --bgc-motion: 75ms; }
:root[data-motion="off"] { --bgc-motion: 0ms; }
`;

/** Shapes that pair with --bgc-seat-N, so a seat never depends on colour alone. */
export const SEAT_SHAPES = ['●', '■', '▲', '◆'] as const;

/** Adds the tokens to a game frame's document. Call once at start-up. */
export function useTokens(doc: Document = document): void {
  const style = doc.createElement('style');
  style.textContent = TOKENS_CSS;
  doc.head.prepend(style);
}
