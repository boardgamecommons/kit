---
name: bgc-rules-schema
description: Formalise a Board Game Commons game's rules into rules.json (state, phases, actions, invariants) with [NEEDS DECISION] cards, then lock it. Use before writing or changing the engine.
---

# Board Game Commons rules schema and lock

Use after `bgc-brief`, and again whenever the rules change. The shape is
`schemas/rules.schema.json` in the CLI package: `node_modules/@boardgamecommons/cli/schemas/rules.schema.json` in a game folder. The game folder's `rules.json` (made by
`bgc init`) is a filled, locked example for the template game: replace its content with this game's.

## Fill rules.json

- `gameId`: the `id` in `bgc.json`. `seats`: `{ "min", "max" }`, 1 to 16.
- `state`: one entry per piece of game state: `name`, `type`, `initial`, and `visibility`:
  `public` (everyone), `owner` (only the seat it belongs to, such as a hand), `secret` (nobody, such as deck order).
- `phases`: `id`, `active` (`turn`, `simultaneous` or `all`) and `transitions`: the phase ids it can move to,
  `[]` where the game ends.
- `actions`: `kind` (becomes the move's `kind`), the `phases` it is legal in, `params` (move field to meaning),
  `revealsHidden` (true when it shows someone hidden information, such as a draw) and `illegalReason`
  (the exact message a player gets for an illegal attempt).
- `invariants`: `id`, `kind` (`determinism`, `hidden-info`, `conservation`, `termination`, `custom`), `rule`.
- `decisions`: one card per open question, ambiguity or assumption you would otherwise make:
  `{ "id", "tag": "[NEEDS DECISION]", "question", "options": [at least 2], "resolution": null }`.
  Ask the designer. Only the designer's answer goes in `resolution`; never fill one in yourself.

While you edit, set `"status": "draft"` and `"lockedSha256": null`.

## Lock

```
bgc rules lock <game folder> --json
bgc rules check <game folder> --json
```

`lock` refuses (exit 1, each problem on stderr) while the file breaks the schema or any decision is unresolved.
`check` exits 0 with `{"ok":true,"locked":true,"unresolvedDecisions":0,...}` only when the file is locked and
unchanged since. Any later edit fails `check` and `push` until the designer agrees and you lock again.

## Done when

`bgc rules check <game folder> --json` prints `"ok":true`. Next: `bgc-engine`.
