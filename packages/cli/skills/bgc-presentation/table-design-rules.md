# Table design rules

The rules every Board Game Commons table follows: the Kit shell and every Reference game, and any game built with
`bgc-presentation`. A game's own `DESIGN.md` says how it applies them, never whether. Platform reach is ADR 0007
in the home repo. The stack is ADR 0005.

## 1. Play is played, chrome is pressed

A game action uses the object the rules talk about: the card, ballot, piece, seat or space. The player taps or
drags that object. Chrome is everything around the game: the menu, settings, log or ledger, confirm, undo and leave.
Only chrome uses the shared button system.

| Do | Don't |
| -- | ----- |
| Ballots are the game's ballot cards. Tap one to lift it, and it flips when cast. | A row of "Yes" and "No" text buttons |
| To choose a player, tap their seat on the table. Eligible seats glow and the rest dim. | A list of name buttons in a panel |
| Tap the card in the hand to pick it. | A card with a "Discard" button under it |
| A peek, veto or power happens on the board or in the hand. | A modal of buttons that describes the action |

- **Guide without buttons.** Use one status line ("Choose a Chancellor"), a highlight on every valid target, and a dim
  on the rest. A highlight is never colour alone: pair it with an outline, a shape or motion.
- **Stage, then confirm.** A move that cannot be undone, or that reveals hidden information, is staged on the
  object (lifted or ringed) and confirmed by one chrome control named for the action ("Discard Fascist", "Cast Ja").
  It never says just "Confirm".
- **A drag is both.** Carrying a piece to its place and letting go is the choice and the confirmation, so a drop plays the
  move. A tap still stages it. Where a drop only fills in part of a move, such as the second of three cards to pass, it
  stages too. So does a slide that starts on an empty space, though a piece comes to the finger: nobody took hold of
  one, and a stray slide must not cost a turn. A piece is only carried from where it lies, such as a heap, a bag or its square.
- **In-world objects are still real controls.** Every legal target is a focusable control through the mirror
  (`move`/`moveIndex`, `data-move-index`) or a DOM overlay. Each has a role, an accessible name ("Nominate Greta"),
  selected and disabled states, a visible focus ring, keyboard access and a target of at least 44 × 44 px.

## 2. Two layers

| Layer | Owns |
| ----- | ---- |
| PixiJS stage | The physical table: the surface, lighting, boards, decks, cards, pieces, and their motion and particles |
| React DOM | The chrome, HUD, sheets and dialogs, and every text label a player reads: names, counts, hints and badges |

Text stays on the canvas only where it is printed art on a board or card. Put names, counts and badges in a
`pointer-events: none` DOM overlay positioned from `model.ts`, so they stay sharp at any pixel density and truncate
with an ellipsis instead of squashing.

## 3. Layout

- **Lay out by window and input, not by device.** Compact is under 600 px wide, medium 600–839, expanded 840–1199
  and large 1200 and up. Combine these with orientation and `pointer`/`hover`. `model.ts` produces the layout; the
  shell never guesses the device.
- **One chrome row.** At compact width the chrome is one row: whose turn it is, with secondary actions in an overflow menu.
  What to do ("Choose a card") is in the bar under the table, in the place Confirm takes once there is a move to confirm.
  The shell splits your one status line itself, so start it with "Your turn:". Don't repeat in a HUD a count the board already shows.
- **Thumbs at the bottom.** The private hand, ballots and the current action sit in a bottom sheet or dock. It
  must not cover the public state the decision depends on.
- **The stage fills the window.** There is no document scroll. Respect `env(safe-area-inset-*)`, and keep chrome
  clear of the window controls in an installed PWA.

## 4. Native feel (shell and HUD only)

- Set `data-platform` once and use it only to choose chrome materials: translucent blur (`14 px`) on Apple, and a tinted
  translucent surface (`10 px` blur) on Windows (button radius stays `8 px` across platforms). Use a solid surface under
  `prefers-reduced-transparency`. The table itself never changes per platform.
- Utility text uses the system font with `tabular-nums`. The game's display faces are for in-world artefacts only.
- Chrome uses `cursor: default`. Pieces use `pointer` or `grab`.
- On the stage and HUD: no text selection, no long-press callout and no tap highlight. The stage has
  `touch-action: none` and the page has `overscroll-behavior: none`.
- `backdrop-filter` goes only on sheets and bars, never on per-seat elements over the WebGL stage.

## 5. Motion and feedback

- A piece in the hand is held by the finger, never chasing it. A small one rides above a fingertip, so it stays in sight.
- Lifting a piece, reaching a place, landing and being refused each have a movement and a sound. Vibration only adds to
  them: many phones and browsers have none.
- Objects move like objects: they lift, flip, slide and settle. Every effect follows the animation setting, and
  Instant shows no motion.
- Within 2 seconds of a move the status line answers whose turn it is and what changed. A polite live region
  announces turns, votes and reveals.

## 6. Accessibility floor (WCAG 2.2 AA)

- axe reports zero violations at every viewport `bgc-visual-refine` lists.
- Dialogs and sheets trap focus, close with Esc and return focus to where it was.
- Text survives 200% zoom without clipping.
- High Contrast replaces shadows and glows with 1–2 px structural borders. The Compatibility renderer shows the same
  pieces in the same places.
- Keyboard: arrow keys move across the board, and focus stays on it when a piece leaves; Esc closes or hides; digits pick from a hand; Enter confirms; ⌘Z or Ctrl+Z undoes. Shortcuts do nothing
  while focus is in a text field or while any panel or dialog is open. Key badges appear only for fine pointers.

## What enforces these rules

| Rule | Enforced by |
| ---- | ----------- |
| No Critical or Serious axe violations, 44 px targets, no clipping or scroll, contrast | `checks/A-1.test.ts` (mvp-check `A-1`) and `bgc-visual-refine` |
| Every game imports the shared table UI from `@boardgamecommons/presentation`; none carries a copy | `packages/cli/test/ui-stage.test.ts` |
| One model for both renderers; every legal move reachable by Tab and Enter | `bgc-visual-refine` cases |
| Play is played, one chrome row, two layers | Judgment: `bgc-visual-refine` reviews it against this file |
