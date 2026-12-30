# Board Game Commons Kit

Write the rules once. Your playtest group plays from a link in the browser, with the rules enforced, secrets kept and
bots for the empty seats.

![Two players' tables side by side. Each sees only the back of the other's card until everyone has chosen, then the cards turn over and the coins go to the winner.](docs/images/two-players.webp)

That is Salvage, one of the starters: about 120 lines of rules, and a table described in two files. On the left is Ada's screen,
on the right Ben's. Until the reveal, Ben's browser is never sent Ada's card, so there is nothing to peek at.

```sh
npm install @boardgamecommons/cli
npx bgc init my-game --template bluff
cd my-game && npm install
npx bgc dev .
```

## Teach a turn

Run `npx bgc tutorial draft .` in a game without a lesson. The Kit tries the opening with a bot, checks the move
and writes `tutorial.json`. Edit the prompts, then run `npx bgc tutorial check .` and restart `npx bgc dev .`.
Open the **Lesson Studio** address. **Try a turn** jumps to the first choice. **Learn** keeps your place in the full
lesson. If you play a different legal move, **Play it anyway** starts a separate game against bots.

To teach a move from your own game, finish an on-device game against bots. Choose **Watch replay**, step to the
position you want and choose **Make a lesson**. Edit each turn and the ending. **Play lesson** checks it on the
board. **Save lesson file** exports a new `tutorial.json` you can open from Studio or add to your game.

Anyone with the link or file can read the deal and the moves through the selected position. The link opens on the
same host and checks the game version. A localhost link works only on your own computer while the host runs.
For a longer lesson or another computer, use the file. The receiving game checks the moves before opening it.

Studio accepts completed local games with a public replay and one human seat. Choose a position before any
simultaneous choices, and include any forced replies. Hosted matches and private replays stay out of Studio.

## Start from the nearest game

| `--template` | You get | It shows you |
| ------------ | ------- | ------------ |
| `cards` | Suit Streak, from a CSV of your own cards if you have one | Hands, a deck, scoring |
| `grid` | Crosslight, lamps and beams on a 7 × 7 board | Pieces, squares, a move made in several taps |
| `bluff` | Salvage, secret bids for sunken coins | Hidden choices made at once, two to four players |

| | |
| - | - |
| ![Crosslight: brass lamps throw beams across a slate board](docs/images/crosslight.webp) | ![Hex: pointing at a hex lights the whole chain it would join, edge to edge](docs/images/hex.webp) |
| ![Hearts: a trick in progress on green felt](docs/images/hearts.webp) | ![Terraces: pointing at a square shows the tile, turned to fit, and what it scores](docs/images/terraces.webp) |

Crosslight is a starter. Hex, Hearts, Spades, Euchre, 500, Cribbage, Oh Hell, Bridge, Gin rummy, Terraces, Go, Reversi, Chess, Chinese Chess, Shogi, Draughts, Backgammon, Loaded Words, Crokinole and Dominoes are in [`packages/games`](packages/games).

## Change one rule

In Crosslight a beam stops at the first lamp it meets. Let it shine through your own:

```diff packages/cli/templates/grid/src/index.ts
-    hits = lamps.find((l) => l.id !== from.id && l.x === x && l.y === y)?.id ?? null;
+    hits = lamps.find((l) => l.seat !== from.seat && l.x === x && l.y === y)?.id ?? null;
```

![The same move before and after the change. Before, the lower lamp's beam stops at the lamp in front. After, it passes through and joins that lamp's beam on Ben's lamp, which is crossed out; the button now reads C1 up, 1 out.](docs/images/one-rule.webp)

The picture, the preview, the button, the screen reader's words and the bot all ask the rules, so nothing else changes.

## What the Kit does for you

- **Rules are a pure function.** You write `setup`, `getLegalMoves`, `applyMove`, and `projectView`: what each seat may see. The Kit adds undo,
  replay, reconnection, turn clocks and bots.
- **Draw a piece once.** Say where things are, and paint each kind of thing in one function. Cards deal, turn over, slide
  and cast shadows on their own, on a GPU stage or a plain canvas.
- **Moves explain themselves.** Point at a move to see what it joins, threatens or scores before you make it.
- **Everyone can play it.** Each table works by touch, mouse, keyboard and screen reader, on a phone or a desktop, in High
  Contrast and with motion off.
- **It looks for your mistakes.** `bgc fuzz` plays many matches hunting for a leaked secret or a rule that gives two answers.
  `bgc bots` finds matches that never end.

```sh
npx bgc rules check .   # rules.json is locked, and unchanged
npx bgc fuzz .          # leaks and nondeterminism
npx bgc bots .          # many bot matches; deadlocks fail
```

`bgc init` copies agent skills into the game, so your own coding agent can help build it. The locked `rules.json` is the
one step it never skips.

The table is built on React 19, Base UI, Motion, `@dnd-kit`, Howler.js and PixiJS v8. Requires Node 26.
