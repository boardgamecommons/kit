---
name: bgc-presentation
description: Build or change a Board Game Commons game's table in ui/ on the React 19 + Base UI + PixiJS v8 stack, with one model read by the stage, the Compatibility renderer and the mirror.
---

# Board Game Commons presentation

Use whenever `ui/` changes. Independent of the rules skills, but the engine's `projectView` is what the table shows,
so build the engine first. `bgc init` gives a working table; change it, don't start over. Start from the nearest one:

| Template | Its game | Shows how to do |
| -------- | -------- | --------------- |
| `cards` | Suit Streak | Hands, a deck, a row of plays, a move that says what it scores |
| `grid` | Crosslight | Pieces on squares, a move made in three taps (piece, square, facing), lines of effect |
| `bluff` | Salvage | Secret choices made at once, a reveal, two to four players round one table |

The stack is fixed (ADR 0005): React 19, Base UI (`@base-ui/react`), Motion (`motion/react`), `@dnd-kit/core`,
Howler.js and PixiJS v8. **Never replace it with a plain HTML/CSS page**, and never write a second game for devices
without WebGL: the Compatibility renderer draws the same model.

For production art, ImageGen briefs and decision coverage, follow [production-art.md](production-art.md).
Read `table-design-rules.md` beside this file first: game actions are played on in-world objects, chrome is pressed,
and text lives in DOM. Only if you write a stage of your own, read the upstream skill `node_modules/pixi.js/skills/pixijs/SKILL.md` and the topic files
it routes you to. Don't copy it here.

## Draw it once

You say where things are and paint each kind of thing once, with the browser's 2D canvas calls. The Kit draws that on the
PixiJS stage and on Compatibility, casts the shadows, and moves, flips, deals and stacks the pieces. You write no
animation code and no PixiJS code.

| File | Owns |
| ---- | ---- |
| `ui/model.ts` | The semantic presentation model: frame in, `Scene` out (items with position, size, label, move, selection). Every decision about what shows lives here. |
| `ui/art.ts` | The look, a `TableArt`: `surface`, `board()`, `piece()`, and `moments()` for one-shot celebrations. Paints only what the item says. |
| `ui/main.ts` | `mount({ model, ...painted(art), board: 'Name for screen readers' })`, and sounds in `onFrame`. |
| `@boardgamecommons/presentation` | Shared shell, mirror, both renderers, motion, Adaptive Quality, materials and ready-made pieces, imported by every game at the Kit's version. |

## Make the table feel physical

- **A thing is one piece wherever it lies.** Give the card in the hand and the same card on the table one `piece`. Say
  where it comes `from` (a deck, a seat) and where it goes `to`; when only the new frame knows, such as who won it, use the
  Scene's `gone`. Change `side` to turn it over, `tilt` to lay it askew.
- **Never leak through motion.** A face-down card's `piece` and `id` must not name the card. `bluff` uses the seat and round.
- **Paint from the pieces the Kit has** before drawing your own: `cardStock`, `playingCard`, `cardBack`, `cardFan`, `die`, `stone`,
  `socket`, `frame`, `outline`, and `p.material('felt' | 'walnut' | 'slate' | ...)`. For a board of real wood, fill with
  `veneer(g, p, walnut, { material: 'walnut', tint: '#623b24' })`, where `walnut`, `maple` and `ebony` come from `@boardgamecommons/presentation/woods`.
- **Say what a piece is made of** with `stuff`: `card`, `wood`, `stone`, `tile` or `chip`. `recorded('wood', () => import('@boardgamecommons/presentation/recorded/wood'))`
  in `ui/main.ts` gives it recorded sounds. There are sets for `cards`, `wood`, `tiles`, `chips` and `dice`.
- **Dice** roll themselves. Give the item `face: d.value` and `rolled: d.rolls` from tabletop's `dice`, a `height` of 3, and paint it with `die`. When
  `rolled` changes the die tumbles, sounds, and comes to rest on `face`. With motion off it is simply there. Say the value in the `label`.
- **A move that takes a while to watch**, such as discs sliding to rest, is shown in steps. Have the rules work out the whole of it, keep in the
  state what the move started from, and give `mount()` `useExtra: (msg) => useShown(msg, steps)`, where `steps(next, prev)` names each step and how long
  it lasts. The model gets the step as its `extra`. A piece with a `track` follows that path by the clock. Set the Scene's `shownTo` to the `seq` shown to
  the end, and the result waits for it. A quick bot's next move waits its turn, and with motion off everything is simply there.
- `height` says how thick a piece is (0 printed on the table, 1 a card, 3 a chunky stone). `cut` gives a figure or a round
  piece a shadow of its own shape.
- **Give every player a figure.** The Scene's `figures` says where each seat's character stands: its feet at `x, y`, and a `size`. The Kit draws
  it on the seat's shape and colour, puts a key on a bot, turns its front to the table, and has it wait for its turn, play, win and lose from the frame. Keep it
  clear of every face-up card, space, score and name. `perform(seat, 'laugh')` asks for something more. A game whose seats have
  portraits of their own leaves `figures` out. A figure's `tone` is that seat's colour in this game, and the panels around the table take it too.
- Lay hands out with `handLayout`, boards with `hexLayout`.
- **A card game for three to seven** starts from `cardTable(narrow, { players, auction, open })` with `trickItems` and `cardArt`. From five up the
  cards of a trick are smaller than your own: set the Scene's `card` to the table's `played`. `turned` is the place of a card turned up for trumps, and
  `auction` and `open` are for three or four. `bidBox` lays out an auction, up to seven bids across and five down (`note` prints what a bid is
  worth under it), `wonBid` keeps the winning bid by its bidder, `kittyItem` is the kitty face down, and `openHand` a hand laid face up. In a doubled pack, name the cards of a hand with `copies` and give `trickItems` its `left`. `pairPlates` puts two pairs' scores
  in the corners. When the last trick deals the next hand, show that trick from the log first, as `packages/games/euchre/ui/hold.ts` does.
- Words in a colour of their own on the bare table take `tone`, not `colour`: high contrast then draws them in the page's ink.
- Words printed on a piece take the piece's `id`, so they go with it when it is dragged. On a small one they also take `within`, the
  room they have: enlarged text then grows only that far and stays on its piece.

## Help the player decide

- **`preview` explains a move before it is made**: `light` names the items it concerns, `value` is a few characters such as
  `2×2 = 4`. Work it out in the model from the view, and say the same in the item's `label`.
- **`steps(msg, local, (move) => ({ path: ['e2', 'e4'], choice }))`** moves a man from place to place: chess, draughts, shogi. Spread `tap(place)` into each
  square, and give the square `rest` (its own box), `dropTarget: goes(place)` and `brings` (the man on it). A chain of jumps is a longer `path`, and
  `choices` holds what a man may become. List the men before the squares, so the squares take the taps.
- **Men and marks**: `chessman` and `draughtsman` paint them, with pictures from `@boardgamecommons/presentation/men/chess` and `/men/draughts`. A chessman's item
  goes in `standing(square)`. `squareMark` shows the last move, the man in hand, where it may go, what it would take and a check.
- **Shogi pieces**: `shogiPiece` paints one with a Japanese character, from the `faces` in `@boardgamecommons/presentation/faces/shogi`. With `simple`, or
  without `faces`, it has a letter and an arrow for each way it goes. It points up, or down with `theirs`. The point is the only thing that says whose a piece is, so never turn a rival's upright.
- **Chinese Chess pieces**: `xiangqiPiece` paints a disc with a Chinese character, from the `faces` in `@boardgamecommons/presentation/faces/xiangqi`. With
  `simple`, or without `faces`, it has a picture and a letter. On a board of crossings, pass `round` to `squareMark`.
- **`squareBoard({ turned })`** seats the player at the other side of the board, `rows` makes it taller than it is wide, and `inTray` sets out taken pieces. `above` leaves
  room over the board on a phone, such as for what the rival has in hand.
- **Mahjong tiles**: `mahjongTile` paints one, `rackLayout` stands up to 14 where a finger can hit each, and `wallLayout` stacks a wall. Pass `mahjongFaces` from
  `@boardgamecommons/presentation/faces/mahjong`, and offer `corner` for players who don't read Chinese. A hidden tile has `face: null` and an `id` made from its
  place. Drawing one shows its player something new, so that move returns `reveal: true`, or undo would let them draw again.
- **Prove that hidden pieces stay hidden**, tiles, dominoes and cards alike. A player's browser is sent the whole view, so a Scene that looks right is not enough. Swap
  every hidden piece in the state for another: the view, `legalMoves`, the events that player may see and the Scene must all come out the same. Make each hidden
  value a string, such as `d5.2`, and list it in `secretsFor`: `bgc fuzz` looks only for strings, so it never finds a leaked number.
- **Dominoes**: `domino` paints one, and `chainLayout` lays the line, which turns at the edges and always fits its box. Its `ends` are the drop targets. `dominoRack` stands a hand on end in as few rows as keep each
  tile wide enough for a finger, and `packages/games/dominoes` uses them all.
- **Chips**: `chipStacks` makes up an amount, `chipRow` sets the stacks out, `chips` paints one, and `chipWords` counts them for the label.
- **`choose(msg, local, ['card', 'wreck'])`** makes a move in several taps. It narrows `legalMoves` a field at a time, so
  the table never offers a step that leads nowhere. Spread `c.tap(field, value)` into the item. `settle` proposes one of the
  moves left, so the last field is optional. Where players choose at once, pass the round as `turn`,
  and give `mount()` a `decision`, such as the round: otherwise a rival's move empties your hand. It must change with every
  new question, even one with the same answers.
- **Every move is said aloud** to players using a screen reader, in the words of `describeEvent`, after the mover's name: `placed at F6`. Without
  it they hear whose turn it is and never what happened. Give `mount()` a `sayEvent` too when the written line has symbols, such as Q♠.
- **`path`** is a lit line for a fact that stays, such as a winning chain. `fx` in `moments()` is decoration and may not play.
- **`fit` and `short`** on a label that sits in a box: enlarged text that no longer fits says `short`, such as the seat's shape, instead of a
  cut-off name.
- **`aim: true`** on a board of many small cells opens a lens under a finger, so the whole board fits a phone. Give each cell
  a `short` name.

## Let players see each other's hands

Give `mount()` a `touch(scene, frame)` and a finger on the bare table shows as a hand on every other screen: a tap knocks, a hold points and a
wiggle waves. Make it with `sceneTouch`, which needs each player's place, the bare table as an ellipse, and `name(item)`.

- **`name` is what keeps secrets.** Name only an item that everyone at the table sees, the same on every screen: a kind, then a number of
  up to two digits, a place or a seat, such as `pair:0`, `cell:6,-3` or `trick:s1`. A room drops a name of any other shape, such as
  `pair:Gold`, and nobody is shown the touch. Return `undefined` for the rest, such as a card in the hand. What a player can choose now is
  never sent, named or not.
- Leave out an empty place where a finger would show what the player is thinking of.
- `fixed: true` says the board lies the same way up for everyone. Without it, a place is turned to each player's own side.
- With it come shaking the table, high fives and nudges. A shake rattles every piece whose `height` isn't 0 and leaves each where it was, so
  a game does nothing for it.
- Test it: press every private item and every legal choice in a match from a fixed seed, and check that `touchAt` gives null.

## Tell the story when it ends

Give `mount()` a `story(frame)`: `how` it was won, the two or three `turns` that swung it and each seat's `best` moment, each
with the `seq` it happened in. Work it out from the public log and view alone, and check it against a match from a fixed seed.
Write players as `{s0}`: the shell puts names in, and leaves them out of a shared picture unless the player turns them on. The
shell asks a fresh copy of your page, so `story` can't use anything seen in play. Don't claim what the table never learnt, such
as who stamped which crate. `painted(art)` paints the picture from your `model` with a spectator's frame, so check that the
finished board reads well with no seat of its own.

## Rules

- Change `model.ts` first, then `art.ts`. A painter that needs a fact the item lacks means the model should say it.
- Every item a player can try gets `move` (and `moveIndex` when legal). The mirror turns it into a real button over the
  stage, at least 44 px, with `data-move-index`; the shell explains a refused move. Set `minWidth` on the `Scene` when
  small targets would otherwise shrink below 44 px on a phone.
- Every drag has a tap: set `draggable` and `dropTarget`, never make drag the only way. The Kit does the holding, the pull
  into a place, the outline, the sound and the vibration.
  - A drop plays the whole move at once, the piece's own `move` or the place's. If that item also has a `select`, the drop
    only chooses, as a tap does.
  - `onto` limits a piece to some places. `rest` on a large area says where a piece dropped anywhere in it lies, such as
    the next place in a trick.
  - `swing: true` for a card: it hangs from the finger, and a flick throws it.
  - `brings` on a space or a bag names the piece a finger there picks up. An `unseen` piece shows only in the hand. An empty
    space that brings a piece from elsewhere only aims it: letting go chooses, and Confirm plays.
  - For a move made in steps, such as several pieces and one Confirm, each place's `select` holds the steps so far and only
    the last place has the `move` too. Where a tap and a drag on the same place mean different things, `lifts` is the
    `select` that picking up from it chooses.
- **A move that taps and drags can't make**, such as a flick that is pulled back and let go, gets a layer of its own: `Over` in `mount()`. It is drawn over
  the stage on both renderers, gets `propose` and `choose`, and marks what takes the finger with `data-play`. It needs a way by taps and a way by
  keyboard too, such as `role="slider"` controls. Crokinole's `ui/aim.tsx` has all three. When there are too many such moves to list, the rules
  say which are allowed with `allowsMove`, and the shell sends one that isn't listed without asking for Confirm.
- The game frame's CSP has no `unsafe-eval`, no `connect-src` and no `media-src`:
  - never `fetch` a picture: `p.image('../assets/a.webp')` gives it, or null until it arrives, and the piece is painted
    again then. A `.webp` imported from `ui/` works too: the import is its address;
  - import sounds (`import hit from './hit.wav'`): `bgc push` bundles them as `data:` URIs that Howler decodes with
    Web Audio. Never `html5: true`.
- Colours come from `--bgc-*` tokens or the game's own palette (`bgc-art-direction`); pair every colour with a shape.
- PixiJS loads only when a GPU tier first draws. Never import `pixi.js` from `ui/`, or it returns to the first download.
  A game that needs its own stage passes `stage: () => import('./draw.ts')` and `Compat` to `mount()` instead of
  `...painted(art)`, and imports PixiJS only in that file.
- High Contrast: `p.contrast` is on. Use solid fills and strong outlines, in black and white by `p.dark`. The Kit drops its
  own shadows, grain and effects.
- Names, counts and scores are `labels`, not paint. Printed words on a piece scale by `p.textScale`.
- Adaptive Quality belongs to the Kit: effects drop with the tier, and software WebGL and slow frames go to Compatibility.
  Players override it in the Display menu.

## Check

```
bgc fuzz <game folder> --seeds 20 --json
bgc dev <game folder>
bgc push <game folder> --registry <url> --json
```

`bgc dev` starts a local Reference host, pushes the game, seats bots, and prints a table link; use `bgc push` when
targeting an existing host. Open the link, take a seat and play a move. Then check the Compatibility renderer: run the
browser with `--disable-webgl`, or choose Compatibility in the Display menu.

## Done when

The pushed table draws on the PixiJS stage and on the Compatibility renderer from one model, a move can be made by
tap and by keyboard, and the browser console is empty. Next: `bgc-visual-refine`.
