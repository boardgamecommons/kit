---
name: bgc-brief
description: Start here for a new Board Game Commons game. Turn the designer's rules prose and component notes into a one-page brief and a component list before any rules.json or code.
---

# Board Game Commons game brief

Use when a designer hands you rules (prose, a PDF, notes) and a component list or CSV and wants a playable,
rules-enforced Board Game Commons game. Do this before `bgc-rules-schema`.

`bgc` below means `node <bgc checkout>/packages/cli/src/main.ts` when the command is not on your PATH.

## Steps

1. Make the game folder from the designer's CSV (it needs `id` and `image` columns, with the images in an
   `images/` folder beside it):
   `bgc init <game-id> --template cards --csv <path/to/cards.csv>`
   With no CSV, start from the nearest template: `cards`, `grid` (pieces on a board) or `bluff` (secret choices made at once).
   The cards template writes `src/cards.ts`, `assets/`, a worked `rules.json` (the template game, Suit Streak), its table in `ui/`
   (React, Base UI and PixiJS; see `bgc-presentation`) and these skills. Run `npm install` in the folder.
2. Write `BRIEF.md` in the game folder, one page:
   - Players (min and max), how long a game takes, how it is won.
   - Setup, the turn or round structure, every action a player can take, how the game ends.
   - What each player can see and what is hidden (hands, deck order, face-down cards).
   - The component list: each CSV column and what the rules use it for.
3. List every gap or contradiction in the prose under `## Open questions`. Do not guess the answers: each one
   becomes a `[NEEDS DECISION]` card in the next skill.

## Done when

`BRIEF.md` exists, covers every rule in the designer's text, and the designer has read the open questions.
Next: `bgc-rules-schema`.
