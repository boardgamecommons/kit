---
name: boardfolk-bots
description: Write a Boardfolk game's computeBotMove and run headless bot matches to find deadlocks and seat imbalance. Use after the engine fuzzes clean.
---

# Boardfolk bots

## Write the bot

`computeBotMove(state, seat)` in `src/index.ts` returns one of `getLegalMoves(state, seat)`. Start simple: a
greedy move (the template plays its highest-scoring card). It must be deterministic for the same state.

## Run matches

```
boardfolk bots <game folder> --matches 20 --json
boardfolk bots <game folder> --matches 200 --seats 4 --json
boardfolk bots <game folder> --matches 20 --bot mcts --json
```

Output: `{"matches","completed","deadlocks","ms"}`. Exit 1 when any match deadlocks; the first problems print on
stderr. A deadlock means a seat was active with no legal move, or the game never ended: check `activeSeats`,
`getLegalMoves` and the `termination` invariant in `rules.json`.

To compare seats, run `boardfolk sim <game folder> --seed <n> --json` over a range of seeds and count
`outcome.winners` by seat. Report a lopsided result to the designer as a question; do not change the rules to fix it.

## Done when

`completed` equals `matches` and `deadlocks` is 0 at every seat count from `seats.min` to `seats.max`.
Next: `boardfolk-verify-and-push`.
