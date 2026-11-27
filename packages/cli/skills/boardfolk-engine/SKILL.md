---
name: boardfolk-engine
description: Implement or change a Boardfolk game's rules engine (src/index.ts, a pure @boardfolk/core Game) strictly from the locked rules.json. Use after rules check passes.
---

# Boardfolk engine

Use once `boardfolk rules check <game folder>` passes. `src/index.ts` must default-export a `Game` from
`@boardfolk/core`; the template's Suit Streak is a complete example to change.

## Rules

- Build only what the locked `rules.json` says. If the code needs a rule it does not state, stop: add a
  `[NEEDS DECISION]` card, ask the designer, lock again. Do not decide it in code.
- Pure and deterministic: no `Math.random`, `Date`, I/O, `fetch`, timers or `cloudflare:*` imports. Randomness comes
  only from the `rng` that `setup` receives (`deck.shuffle(deck.create(ids), rng)` from `@boardfolk/tabletop`).
- State is plain JSON. Never mutate it; return a new state.
- Map rules.json to the Game:
  - each `action` is a move `{ kind, ...params }`; `getLegalMoves` lists them only in their phases, and
    `applyMove` returns `{ ok: false, error: <illegalReason> }` for anything illegal;
  - set `reveal: true` on a move result when the action has `revealsHidden: true`;
  - `owner` state goes only to its seat in `projectView`; `secret` state goes to nobody;
  - `secretsFor(state, viewer)` returns every value that seat must not see (other hands, deck order): the leak
    fuzzer searches every frame for them;
  - `activeSeats` follows the phase's `active`; `outcome` returns null until the end, then `{ winners, scores }`.
- Use `@boardfolk/tabletop` (deck, hand, squareGrid, counters) before writing your own helpers.

## Check as you go

```
boardfolk sim <game folder> --seed 1 --json
boardfolk fuzz <game folder> --seeds 20 --json
```

## Done when

`fuzz` prints `{"leaks":0,"nondeterministic":0}` and `sim` finishes with an outcome. Next: `boardfolk-bots`.
