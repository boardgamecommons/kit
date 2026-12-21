---
name: bgc-bots
description: Write a Board Game Commons game's computeBotMove and run headless bot matches to find deadlocks and seat imbalance. Use after the engine fuzzes clean.
---

# Board Game Commons bots

## Write the bot

`computeBotMove(state, seat, rng)` in `src/index.ts` returns one of `getLegalMoves(state, seat)`. Start simple: a
greedy move (the template plays its highest-scoring card). It must be pure and deterministic for the same `state` and
`rng` (never use `Math.random`).

For games with hidden information, write a fair bot: read only what `projectView(state, seat)` exposes — never peek at
other seats' hands, hidden roles, or deck order in `state`.

## Run matches

```
bgc bots <game folder> --matches 20 --json
bgc bots <game folder> --matches 200 --seats 4 --json
bgc bots <game folder> --matches 20 --bot mcts --json
```

Note: `--bot mcts` runs `mcts` directly on the full `state` (so it sees hidden information); use it for deadlock and
stress testing rather than judging fair-bot strength in hidden-information games.

Output: `{"matches","completed","deadlocks","ms"}`. Exit 1 when any match deadlocks; the first problems print on
stderr. A deadlock means a seat was active with no legal move, or the game never ended: check `activeSeats`,
`getLegalMoves` and the `termination` invariant in `rules.json`.

To compare seats, run `bgc sim <game folder> --seed <n> --json` over a range of seeds and count
`outcome.winners` by seat. Report a lopsided result to the designer as a question; do not change the rules to fix it.

## Done when

`completed` equals `matches` and `deadlocks` is 0 at every seat count from `seats.min` to `seats.max`.
Next: `bgc-verify-and-push`.
