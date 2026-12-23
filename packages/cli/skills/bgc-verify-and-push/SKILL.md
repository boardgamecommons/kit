---
name: bgc-verify-and-push
description: Run the full Board Game Commons gate (rules check, fuzz, sim, bots) and publish with bgc push to a private playtest link. Use when a game is ready to share or after any change.
---

# Board Game Commons verify and push

Run these in order. Stop at the first failure and fix it with the matching skill.

```
bgc rules check <game folder> --json        # "ok":true, "locked":true, "unresolvedDecisions":0
bgc fuzz <game folder> --seeds 20 --json    # {"leaks":0,"nondeterministic":0}
bgc sim <game folder> --seed 1 --json       # an outcome
bgc bots <game folder> --matches 20 --json  # completed equals matches, deadlocks 0
bgc tutorial check <game folder> --json     # "ok":true, when there is a tutorial.json (bgc-tutorial writes one)
bgc push <game folder> --registry <url> --json
```

Every command exits non-zero on failure. `push` runs `rules check` itself and refuses an unlocked, changed or
undecided `rules.json`. Never edit `lockedSha256` by hand to get past it: ask the designer, then
`bgc rules lock`. `--registry` defaults to `BGC_REGISTRY_URL`. If a table on the host misbehaves after a change,
`bgc replay <game folder> <table link>` replays its finished log on your rules and names the move where they part. A hosted host also needs the Designer token its admin issued you, in `BGC_TOKEN`.

`push` prints `{"versionId","link","linkToken"}`. The link is private: only people given it can open it.
To ship a change, raise `version` in `bgc.json` and push again; running tables stay on their version.

## Done when

`push` printed a `versionId` and `link`, and opening the link shows the game. Give the designer the link.
