---
name: boardfolk-verify-and-push
description: Run the full Boardfolk gate (rules check, fuzz, sim, bots) and publish with boardfolk push to a private playtest link. Use when a game is ready to share or after any change.
---

# Boardfolk verify and push

Run these in order. Stop at the first failure and fix it with the matching skill.

```
boardfolk rules check <game folder> --json        # "ok":true, "locked":true, "unresolvedDecisions":0
boardfolk fuzz <game folder> --seeds 20 --json    # {"leaks":0,"nondeterministic":0}
boardfolk sim <game folder> --seed 1 --json       # an outcome
boardfolk bots <game folder> --matches 20 --json  # completed equals matches, deadlocks 0
boardfolk push <game folder> --registry <url> --json
```

Every command exits non-zero on failure. `push` runs `rules check` itself and refuses an unlocked, changed or
undecided `rules.json`. Never edit `lockedSha256` by hand to get past it: ask the designer, then
`boardfolk rules lock`. `--registry` defaults to `BOARDFOLK_REGISTRY_URL`.

`push` prints `{"versionId","link","linkToken"}`. The link is private: only people given it can open it.
To ship a change, raise `version` in `boardfolk.json` and push again; running tables stay on their version.

## Done when

`push` printed a `versionId` and `link`, and opening the link shows the game. Give the designer the link.
