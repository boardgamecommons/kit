---
name: bgc-bots
description: Write a Board Game Commons game's computeBotMove and run headless bot matches to find deadlocks and seat imbalance. Use after the engine fuzzes clean.
---

# Board Game Commons bots

## Write the bot

`computeBotMove(state, seat, rng)` in `src/index.ts` returns one of `getLegalMoves(state, seat)`, or a move that `allowsMove` takes. Start simple: a
greedy move (the template plays its highest-scoring card). It must be pure and deterministic for the same `state` and
`rng` (never use `Math.random`).

For games with hidden information, write a fair bot: read only what `projectView(state, seat)` exposes — never peek at
other seats' hands, hidden roles, or deck order in `state`. Do not use determinised MCTS (sampling hidden states and
running MCTS across them); write a fast, pure policy over `projectView(state, seat)` instead.

Bots can also play in tiers: `computeBotMove` takes a fourth argument, `'easy'`, `'normal'` or `'hard'` (default
`'normal'`). Set `"botDifficulty": true` in `bgc.json` once each tier plays differently, and tables offer the choice.
`mctsOptionsForDifficulty(difficulty, { baseIterations })` gives an MCTS bot its budget for a tier.

Verify fairness with a hidden-state-swap test in `test/game.test.ts`: build two states whose `projectView(state, seat)`
is identical while hidden information differs (swap or shuffle other seats' hands, hidden roles, or the unseen deck),
call `computeBotMove(state, seat, createRng(seed))` on both with the same seed, and assert the returned moves are equal.

## Run matches

```
bgc bots <game folder> --matches 20 --json
bgc bots <game folder> --matches 200 --seats 4 --json
bgc bots <game folder> --matches 20 --bot mcts --json
```

Note: `--bot mcts` runs `mcts` directly on the full `state` (so it sees hidden information); use it only for deadlock
and stress testing rather than as a fair bot or to judge fair-bot strength in hidden-information games.

Output: `{"matches","completed","deadlocks","ms"}`. Exit 1 when any match deadlocks; the first problems print on
stderr. A deadlock means a seat was active with no legal move, or the game never ended: check `activeSeats`,
`getLegalMoves` and the `termination` invariant in `rules.json`.

A game with options plays at least one match for every pair of option values, each at the largest table that allows it (a range
of more than 8 values counts only its default and its two ends), and a problem names the options it was played with. `--option <name>=<value>` plays one setup only: use it to judge how even the sides
are when that option changes. The bot must read an option from its view, not assume the default.

To compare seats, run `bgc sim <game folder> --seed <n> --json` over a range of seeds and count
`outcome.winners` by seat. Report a lopsided result to the designer as a question; do not change the rules to fix it.

## Done when

`completed` equals `matches` and `deadlocks` is 0 at every seat count from `seats.min` to `seats.max`.
Next: `bgc-verify-and-push`.
