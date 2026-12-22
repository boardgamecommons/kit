// Design tokens (PRD §9) shared by the shell and every game frame, so both read as one system.
// The shell imports TOKENS_CSS into its stylesheet; a game frame calls useTokens() once.
// Colours meet 4.5:1 against their paired surface in both themes; every colour is paired with a shape.

// High Contrast (ADR 0005 (a)3): black and white surfaces, solid lines, darker or lighter inks. It follows the OS
// (prefers-contrast: more) unless a game's Display menu sets data-contrast on the root to "more" or "standard".
const HC_LIGHT = `--bgc-bg: #ffffff; --bgc-surface: #ffffff; --bgc-ink: #000000; --bgc-ink-soft: #1d1b18; --bgc-line: #000000; --bgc-control-border: #000000;
  --bgc-accent: #0b3d91; --bgc-on-accent: #ffffff; --bgc-focus: #9a3a00; --bgc-focus-ring: #ffd400; --bgc-focus-halo: #000000;
  --bgc-legal: #0b4d24; --bgc-legal-bg: #ffffff; --bgc-danger: #7d0f0a; --bgc-danger-bg: #ffffff;
  --bgc-seat-0: #0b3d91; --bgc-seat-1: #7d0f0a; --bgc-seat-2: #0b4d24; --bgc-seat-3: #4a1f80;
  --bgc-seat-4: #064d54; --bgc-seat-5: #7a3400; --bgc-seat-6: #750e47; --bgc-seat-7: #4f3b00;
  --bgc-red-suit: #8f0f0a; --bgc-black-suit: #000000;
  --bgc-btn-primary-bg: #0b3d91; --bgc-btn-primary-hover: #072b68; --bgc-btn-primary-fg: #ffffff; --bgc-btn-primary-border: #0b3d91;
  --bgc-btn-secondary-bg: #ffffff; --bgc-btn-secondary-hover: #e6e6e6; --bgc-btn-secondary-fg: #000000; --bgc-btn-secondary-border: #000000;
  --bgc-btn-danger-bg: #7d0f0a; --bgc-btn-danger-hover: #5c0a07; --bgc-btn-danger-fg: #ffffff; --bgc-btn-danger-border: #7d0f0a;
  --bgc-btn-quiet-bg: transparent; --bgc-btn-quiet-hover: #e6e6e6; --bgc-btn-quiet-fg: #000000; --bgc-btn-quiet-border: #000000;
  --bgc-btn-disabled-bg: #f0f0f0; --bgc-btn-disabled-fg: #1d1b18; --bgc-btn-disabled-border: #55504a;
  --bgc-btn-selected-ring: #9a3a00;`;
const HC_DARK = `--bgc-bg: #000000; --bgc-surface: #000000; --bgc-ink: #ffffff; --bgc-ink-soft: #e6e6e6; --bgc-line: #ffffff; --bgc-control-border: #ffffff;
  --bgc-accent: #9cc8ff; --bgc-on-accent: #000000; --bgc-focus: #ffb35c; --bgc-focus-ring: #ffd400; --bgc-focus-halo: #000000;
  --bgc-legal: #9ff0b8; --bgc-legal-bg: #000000; --bgc-danger: #ffaaa3; --bgc-danger-bg: #000000;
  --bgc-seat-0: #9cc8ff; --bgc-seat-1: #ffaaa3; --bgc-seat-2: #9ff0b8; --bgc-seat-3: #dcc2ff;
  --bgc-seat-4: #8ae8f0; --bgc-seat-5: #ffc078; --bgc-seat-6: #ffa8d6; --bgc-seat-7: #f0dc82;
  --bgc-red-suit: #ffaaa3; --bgc-black-suit: #ffffff;
  --bgc-btn-primary-bg: #9cc8ff; --bgc-btn-primary-hover: #c4dfff; --bgc-btn-primary-fg: #000000; --bgc-btn-primary-border: #ffffff;
  --bgc-btn-secondary-bg: #000000; --bgc-btn-secondary-hover: #222222; --bgc-btn-secondary-fg: #ffffff; --bgc-btn-secondary-border: #ffffff;
  --bgc-btn-danger-bg: #ffaaa3; --bgc-btn-danger-hover: #ffc8c3; --bgc-btn-danger-fg: #000000; --bgc-btn-danger-border: #ffffff;
  --bgc-btn-quiet-bg: transparent; --bgc-btn-quiet-hover: #222222; --bgc-btn-quiet-fg: #ffffff; --bgc-btn-quiet-border: #ffffff;
  --bgc-btn-disabled-bg: #141414; --bgc-btn-disabled-fg: #d6d6d6; --bgc-btn-disabled-border: #8a8a8a;
  --bgc-btn-selected-ring: #ffd400;`;
const HC_CHROME = `--bgc-chrome-bg: var(--bgc-bg); --bgc-chrome-blur: none; --bgc-chrome-highlight: none; --bgc-chrome-border: var(--bgc-line); --bgc-sheet-bg: var(--bgc-surface); --bgc-sheet-blur: none;`;
// The Kit's High Contrast values always win over a host's theme (ticket 70): they are !important, and they are set
// again on the shell's root ([data-bgc-shell]), so a theme a host sets on :root or on an ancestor of the shell can't
// replace them.
const important = (css: string) => css.replace(/;/g, ' !important;');
const highContrast = (root: string) => {
  const at = `${root}, ${root} [data-bgc-shell]`;
  return `${at} { ${important(HC_LIGHT + HC_CHROME)} } @media (prefers-color-scheme: dark) { ${at} { ${important(HC_DARK)} } }`;
};

export const TOKENS_CSS = `:root {
  color-scheme: light dark;
  --bgc-font: system-ui, -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, sans-serif;
  --bgc-text-sm: 0.875rem; --bgc-text: 1rem; --bgc-text-lg: 1.25rem; --bgc-text-xl: 1.5rem;
  --bgc-space-1: 4px; --bgc-space-2: 8px; --bgc-space-3: 12px; --bgc-space-4: 16px; --bgc-space-6: 24px;
  --bgc-radius: 10px; --bgc-target: 44px; --bgc-target-fine: 24px;
  --bgc-btn-radius: 8px; --bgc-btn-pad-x: var(--bgc-space-4); --bgc-btn-gap: var(--bgc-space-2); --bgc-btn-weight: 650;
  --bgc-motion: 150ms; --bgc-ease: cubic-bezier(.2,.7,.2,1);
  --bgc-chrome-bg: var(--shell-bg, var(--bgc-surface));
  --bgc-chrome-blur: none;
  --bgc-chrome-highlight: none;
  --bgc-chrome-border: var(--shell-line, var(--bgc-line));
  --bgc-sheet-bg: var(--shell-surface, var(--bgc-surface));
  --bgc-sheet-blur: none;
  --bgc-bg: #f6f4ef; --bgc-surface: #ffffff; --bgc-ink: #1d1b18; --bgc-ink-soft: #55504a; --bgc-line: #c9c2b6; --bgc-control-border: #767067;
  --bgc-accent: #1f5fa8; --bgc-on-accent: #ffffff; --bgc-focus: #b4500f; --bgc-focus-ring: #ffd400; --bgc-focus-halo: #111111;
  --bgc-legal: #1d6b3a; --bgc-legal-bg: #e3f3e8; --bgc-danger: #a3221b; --bgc-danger-bg: #fbe7e5;
  --bgc-seat-0: #1f5fa8; --bgc-seat-1: #a3221b; --bgc-seat-2: #1d6b3a; --bgc-seat-3: #6b3fa0;
  --bgc-seat-4: #0e6b73; --bgc-seat-5: #a34900; --bgc-seat-6: #9e1f63; --bgc-seat-7: #6d5210;
  --bgc-red-suit: #b0201a; --bgc-black-suit: #1d1b18;
  --bgc-btn-primary-bg: #1f5fa8; --bgc-btn-primary-hover: #184d8a; --bgc-btn-primary-fg: #ffffff; --bgc-btn-primary-border: #1f5fa8;
  --bgc-btn-secondary-bg: #ffffff; --bgc-btn-secondary-hover: #eeebe4; --bgc-btn-secondary-fg: #1d1b18; --bgc-btn-secondary-border: #6e6860;
  --bgc-btn-danger-bg: #a3221b; --bgc-btn-danger-hover: #831a14; --bgc-btn-danger-fg: #ffffff; --bgc-btn-danger-border: #a3221b;
  --bgc-btn-quiet-bg: transparent; --bgc-btn-quiet-hover: #eae5dc; --bgc-btn-quiet-fg: #1d1b18; --bgc-btn-quiet-border: transparent;
  --bgc-btn-disabled-bg: #ebe7df; --bgc-btn-disabled-fg: #544f49; --bgc-btn-disabled-border: #bdb6ab;
  --bgc-btn-selected-ring: #b4500f;
}
:root[data-platform="macos"], :root[data-platform="ios"] {
  --bgc-chrome-bg: rgb(22 20 17 / 0.8);
  --bgc-chrome-blur: blur(14px) saturate(140%);
  --bgc-chrome-highlight: inset 0 1px 0 rgb(255 255 255 / 0.14);
  --bgc-chrome-border: rgb(255 255 255 / 0.14);
  --bgc-sheet-bg: rgb(32 28 24 / 0.86);
  --bgc-sheet-blur: blur(14px) saturate(135%);
}
:root[data-platform="windows"] {
  --bgc-chrome-bg: linear-gradient(180deg, rgb(34 31 27 / 0.92), rgb(24 22 19 / 0.94));
  --bgc-chrome-blur: blur(10px);
  --bgc-chrome-highlight: inset 0 1px 0 rgb(255 255 255 / 0.08);
  --bgc-chrome-border: rgb(255 255 255 / 0.16);
  --bgc-sheet-bg: rgb(34 31 27 / 0.94);
  --bgc-sheet-blur: blur(10px);
}
@media (prefers-reduced-transparency: reduce) {
  :root, :root[data-platform="macos"], :root[data-platform="ios"], :root[data-platform="windows"] {
    --bgc-chrome-bg: var(--shell-bg, var(--bgc-surface));
    --bgc-chrome-blur: none;
    --bgc-chrome-highlight: none;
    --bgc-chrome-border: var(--shell-line, var(--bgc-line));
    --bgc-sheet-bg: var(--shell-surface, var(--bgc-surface));
    --bgc-sheet-blur: none;
  }
}
@media (prefers-color-scheme: dark) { :root {
  --bgc-bg: #16181b; --bgc-surface: #22252a; --bgc-ink: #f1eee8; --bgc-ink-soft: #b9b3aa; --bgc-line: #4a4f57; --bgc-control-border: #747b86;
  --bgc-accent: #7fb0ec; --bgc-on-accent: #0d1a2b; --bgc-focus: #f0a35e; --bgc-focus-ring: #ffd400; --bgc-focus-halo: #000000;
  --bgc-legal: #7fd29b; --bgc-legal-bg: #1c3325; --bgc-danger: #f2918a; --bgc-danger-bg: #3a1f1d;
  --bgc-seat-0: #7fb0ec; --bgc-seat-1: #f2918a; --bgc-seat-2: #7fd29b; --bgc-seat-3: #c5a3ee;
  --bgc-seat-4: #66d1d9; --bgc-seat-5: #f0a860; --bgc-seat-6: #f28ec2; --bgc-seat-7: #d9c46c;
  --bgc-red-suit: #f2918a; --bgc-black-suit: #f1eee8;
  --bgc-btn-primary-bg: #7fb0ec; --bgc-btn-primary-hover: #9bc3f3; --bgc-btn-primary-fg: #0d1a2b; --bgc-btn-primary-border: #7fb0ec;
  --bgc-btn-secondary-bg: #262a30; --bgc-btn-secondary-hover: #32373f; --bgc-btn-secondary-fg: #f1eee8; --bgc-btn-secondary-border: #5a606a;
  --bgc-btn-danger-bg: #6b231b; --bgc-btn-danger-hover: #832c22; --bgc-btn-danger-fg: #fff2ef; --bgc-btn-danger-border: #f2918a;
  --bgc-btn-quiet-bg: transparent; --bgc-btn-quiet-hover: #2c3037; --bgc-btn-quiet-fg: #f1eee8; --bgc-btn-quiet-border: transparent;
  --bgc-btn-disabled-bg: #1b1e22; --bgc-btn-disabled-fg: #b3ada4; --bgc-btn-disabled-border: #3d424a;
  --bgc-btn-selected-ring: #f0a35e;
} }
${highContrast(':root[data-contrast="more"]')}
@media (prefers-contrast: more) {
  ${highContrast(':root:not([data-contrast="standard"])')}
}
@media (prefers-reduced-motion: reduce) { :root { --bgc-motion: 0ms; } }
:root[data-motion="2x"] { --bgc-motion: 75ms; }
:root[data-motion="off"] { --bgc-motion: 0ms; }
`;

/** Shapes that pair with --bgc-seat-N, so a seat never depends on colour alone. */
export const SEAT_SHAPES = ['●', '■', '▲', '◆', '★', '✦', '✚', '▼'] as const;

/** Adds the tokens to a game frame's document. Call once at start-up. */
export function useTokens(doc: Document = document): void {
  const style = doc.createElement('style');
  style.textContent = TOKENS_CSS;
  doc.head.prepend(style);
}
