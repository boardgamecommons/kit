# Board Game Commons Kit

Build a rules-enforced board game your playtest group can play from a link in the browser.

```sh
npm install @boardgamecommons/cli
npx bgc init my-game --template cards
cd my-game && npm install
npx bgc dev .
npx bgc rules check .
npx bgc sim .
```

`bgc init` copies agent skills into the game, so your own coding agent can help build it. The locked
`rules.json` is the one step it never skips.

The game's table in `ui/` is built on React 19, Base UI, Motion, `@dnd-kit`, Howler.js and PixiJS v8. One model
drives the PixiJS stage, a Compatibility renderer for devices without usable WebGL, and an accessible layer of real
buttons. Run `npm install` in the new folder before `bgc dev` or `bgc push`.

Requires Node 26.
