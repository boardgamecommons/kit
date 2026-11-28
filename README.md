# Board Game Commons Kit

Build a rules-enforced board game your playtest group can play from a link in the browser.

```sh
npm install @boardgamecommons/cli
npx bgc init my-game --template cards
npx bgc rules check my-game
npx bgc sim my-game
```

`bgc init` copies agent skills into the game, so your own coding agent can help build it. The locked
`rules.json` is the one step it never skips.

Requires Node 26. Code is Apache-2.0; see `REUSE.toml` for skills, templates and docs.
