# Design System: Board Game Commons Kit shell
**Source of truth:** `packages/core/src/frame-kit.ts` (the `--bgc-*` tokens shared by the shell and every game frame). The
shell's styles are in `apps/web/src/app.css`. The rules every table follows are in
`packages/cli/skills/bgc-presentation/table-design-rules.md`; read them first. This file describes the look, and that
file decides what is a button.

## 1. Visual Theme & Atmosphere
A quiet frame around a loud table. The shell is restrained, utilitarian and near-invisible: one slim row of chrome,
system type and neutral warm surfaces, so each game's own atmosphere (walnut, felt, slate) owns the screen. Density is
low. The shell shows whose turn it is, what the player can do and how to leave. Everything else sits one tap away in a
drawer or menu. "Native" means the chrome follows the host OS, under ADR 0007. The table never changes per platform.

## 2. Color Palette & Roles
Light, dark and High Contrast sets switch together. Every meaning also has a shape or label, never colour alone.

| Role | Light | Dark | High Contrast (light / dark) | Used for |
| ---- | ----- | ---- | ---------------------------- | -------- |
| Paper Ground | Warm parchment (#f6f4ef) | Graphite night (#16181b) | Pure white (#ffffff) / Pure black (#000000) | Page background behind the stage |
| Card Surface | Clean white (#ffffff) | Charcoal slate (#22252a) | #ffffff / #000000 | Bars, drawers, dialogs |
| Ink | Near-black umber (#1d1b18) | Bone white (#f1eee8) | #000000 / #ffffff | Body text |
| Soft Ink | Warm stone grey (#55504a) | Ash (#b9b3aa) | #1d1b18 / #e6e6e6 | Secondary text, control borders |
| Hairline | Linen grey (#c9c2b6) | Gunmetal (#4a4f57) | #000000 / #ffffff | Dividers |
| Action Blue | Lapis (#1f5fa8) on white text (#ffffff) | Sky (#7fb0ec) on midnight text (#0d1a2b) | #0b3d91 / #9cc8ff | The one primary chrome action per view; links |
| Focus Amber | Burnt orange (#b4500f) | Apricot (#f0a35e) | #9a3a00 / #ffb35c | 3 px focus outline, 2 px offset |
| Legal Green | Forest (#1d6b3a) on mint (#e3f3e8) | Fern (#7fd29b) on pine (#1c3325) | #0b4d24 / #9ff0b8 | Legal-move rings and "your turn" |
| Danger Red | Brick (#a3221b) on blush (#fbe7e5) | Coral (#f2918a) on oxblood (#3a1f1d) | #7d0f0a / #ffaaa3 | Refusals, destructive chrome |

A game can bring its own palette for its table (`art-direction.json`) and may theme the chrome tokens to match. It
keeps these roles and their contrast ratios.

## 3. Typography Rules
- **Utility text** uses the host's system face (`system-ui, -apple-system, "Segoe UI", Roboto, sans-serif`) with
  `tabular-nums` for counts and clocks: status, menus, settings, logs and badges. It is what makes chrome feel native.
- **Scale:** small 0.875 rem, body 1 rem, large 1.25 rem, extra-large 1.5 rem, all in `rem` so the player's text setting
  reaches them. Weight 600 for labels, 650 for chrome buttons (`--bgc-btn-weight`), and 700 for primary and danger
  buttons and the wordmark.
- **Display faces** belong to the game and only to in-world artefacts: board headers, cards, dossiers. They never
  appear in chrome.

## 4. Component Stylings
- **Chrome buttons:** subtly rounded corners (8 px via `--bgc-btn-radius`; cards, drawers and dialogs use 10 px via
  `--bgc-radius`), at least 44 × 44 px, and an inline icon plus a label. There are five roles. Primary is solid Action
  Blue, one per view. Secondary is a surface with a Soft Ink border. Danger is Danger Red. Quiet is borderless. Icon
  buttons always carry an accessible name, and a visible label or tooltip. Every button has hover, focus-visible,
  pressed (`translateY(1px) scale(0.985)` over 150 ms), selected, busy (`aria-busy`) and disabled states. Disabled stays
  legible: it uses a dashed border and keeps the text colour, never only an opacity wash. **Game actions are not chrome
  buttons** (see the table rules, §1).
- **Bars and drawers:** a Card Surface with a hairline bottom or edge, and no shadow at rest. On installed Apple
  platforms the bar may become a translucent pill: blur 14 px, a tinted fill and a 1 px inner highlight, falling back
  to solid under `prefers-reduced-transparency` (Windows uses a tinted translucent surface with blur 10 px). A drawer
  slides from the edge and holds the log, seats, invite QR and settings.
- **Dock:** the panel for someone the match has not started for: an invited guest (game, host, open seats, one name
  field) or a host waiting for players (seats, then Share and Copy). It sits under the table at compact width and beside
  it, 21 rem wide, from 720 px or in a short window, so it never covers the table. The one thing it asks for is on
  screen without scrolling.
- **Dialogs and sheets:** subtly rounded, with a 72% black backdrop. Focus is trapped and returns when the dialog
  closes, and Esc closes it. Sheets anchor to the bottom at compact width.
- **Inputs:** a 1.5 px Soft Ink stroke on Card Surface, the same radius and 44 px height as buttons, and a visible label
  above each field.

## 5. Layout Principles
- **Window classes:** compact is under 600 px, medium 600–839, expanded 840–1199 and large 1200 and up. Combine them
  with orientation and pointer type. The layout comes from the game's `model.ts`, never from guessing the device.
- **Chrome budget:** one row at compact width (the turn pill, then contextual Undo and Confirm, then an overflow menu),
  padded by the safe-area insets and kept clear of the window controls. The stage takes the rest of the window with no
  document scroll.
- **Spacing:** a 4 px base (4, 8, 12, 16 and 24 px). Use generous gaps around chrome so the table breathes.
- **Motion:** 150 ms with a soft ease-out (`cubic-bezier(.2,.7,.2,1)`). The animation setting halves it (2x) or zeroes
  it (Instant), and `prefers-reduced-motion` zeroes it.
