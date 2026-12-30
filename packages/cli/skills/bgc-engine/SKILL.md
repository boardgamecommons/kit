---
name: bgc-engine
description: Implement or change a Board Game Commons game's rules engine (src/index.ts, a pure @boardgamecommons/core Game) strictly from the locked rules.json. Use after rules check passes.
---

# Board Game Commons engine

Use once `bgc rules check <game folder>` passes. `src/index.ts` must default-export a `Game` from
`@boardgamecommons/core`; the template's game is a complete example to change.

## Rules

- Build only what the locked `rules.json` says. If the code needs a rule it does not state, stop: add a
  `[NEEDS DECISION]` card, ask the designer, lock again. Do not decide it in code.
- Pure and deterministic: no `Math.random`, `Date`, I/O, `fetch`, timers or `cloudflare:*` imports. Randomness comes
  only from the `rng` passed to `setup(ctx)`, `applyMove(state, seat, move, rng)`, and `computeBotMove(state, seat, rng)`
  (for example `deck.shuffle(deck.create(ids), rng)` from `@boardgamecommons/tabletop`).
- Keep state exact: only `+ - * /`, `Math.floor`, `ceil`, `round`, `trunc`, `abs`, `min`, `max`, `sign`, `sqrt` and `imul`.
  `**`, `Math.log`, `Math.sin` and the like end in different last digits in a browser and on the host, where the same
  game also runs. A bot may use them to choose a move.
- Anyone can download a published version's rules. Nothing hidden may be written in them: a puzzle's answer or a secret
  code comes from the `rng`, never from a constant.
- State is plain JSON. Never mutate it; return a new state.
- Map rules.json to the Game:
  - each `action` is a move `{ kind, ...params }`; `getLegalMoves` lists them only in their phases, and
    `applyMove(state, seat, move, rng)` returns `{ ok: false, error: <illegalReason> }` for anything illegal;
  - `allowsMove?(view, seat, move)` is only for moves too many to list, such as a flick `{ kind: 'flick', from, angle, power }`: it returns `true`
    for one that `getLegalMoves` left out. `getLegalMoves` then returns a small sample, never empty for an active seat. It gets the seat's
    view, not the state. `applyMove` still words the refusal, so its `error` must say only what the seat can see, and it must play every move
    that `allowsMove` took. A player can
    send anything, so check that each field is a whole number in range and that there are no others: the move is kept in the log as sent;
  - `asking?(state)` is for a question whose answerers are a secret, such as who may claim a discard. It returns true while the question is open. Ask after every
    discard, keep everyone asked in `activeSeats` until they answer, and give a seat with nothing to choose one legal move, `pass`: the room makes it. Nobody
    is told who had a choice or who answered. Give each answer `reveal: true` and no event until the last, then put the result in an event whose `seat` is whoever it went to;
  - set `reveal: true` on a move result when the action has `revealsHidden: true`, drawing a card or a tile included;
  - undo never crosses a move that used `rng`, so a roll needs no `reveal`. Log the values as numbers, `{ type: 'rolled', dice: [3, 5] }`,
    and let the table's `describeEvent` put them into words: `fuzz` reads a `summary` that names a roll as a leak;
  - `owner` state goes only to its seat in `projectView`; `secret` state goes to nobody;
  - `secretsFor(state, viewer)` returns every value that seat must not see (other hands, deck order): the leak
    fuzzer searches every frame for them;
  - `secretAudiences?(state)` returns `Record<string, SeatId[]>` naming the intended private audience for any token
    shared among a subset of seats (never spectators); admission leak fuzzing enforces these audiences;
  - `options?: GameOption[]` lists what a table may change: a `switch`, a `range` (`min`, `max`, `step`) or a `choice`, each with
    an `id`, a `label` of a few words and a `default` that is the game as `rules.json` describes it. Add `seats: [7, 8]` when only
    those tables may change it. `setup` gets every value as `options`; keep what later moves need in the state, and show players
    what matters in the view. Offer few options and only ones worth playing: every value of each is tested with every value of the others
    (a range of more than 8 values only at its default and its two ends);
  - `publicReplay?: boolean`: set `false` when the seed or action log must stay private after the match ends (`GET /api/v1/tables/:id/replay` then returns `403`);
  - `tableBallot?(state)` returns `{ title, choices: { label, move }[] }` during a simultaneous vote on a shared table, or `null` outside the voting phase;
  - `turnSecondsFor?(state)` returns a per-phase turn time limit in seconds, or `null` to pause the clock (omit to use the table's `turnSeconds`);
  - `phaseKey?(state)` returns an optional phase key (`string | null`) for the turn clock so partial simultaneous moves with the same key keep the running deadline;
  - `handleAbandon(state, seat)` returns the state after `seat` leaves for good (a bot takes over or the seat is skipped);
  - `activeSeats` follows the phase's `active`; `outcome` returns null until the end, then `{ winners, scores }`.
- Teams, only in a game that has them:
  - `teams?(state)` returns each seat's team by the name players read, `{ s0: 'Red', s1: 'Blue' }`. Everyone sees it, so leave out sides
    that are still secret;
  - `teamChat?(state)` lists the seats that may write to their team alone now. Omit it where the rules forbid partners to talk, and leave
    out a seat that must keep quiet, such as a clue-giver;
  - what partners share goes in `secretAudiences`, with `visibleTo: teams.side(t, seat)` on its events. Never give a rival's seat;
  - end with `teams.outcome(t, ['Red'], { Red: 12, Blue: 9 })`: every seat of the team wins.
- A game the whole table plays against ends with `{ winners: seats, together: { won: true, level: 3, levels: 5 } }`, or with `winners: []` and
  `won: false`. Leave the levels out if it has none.
- Use `@boardgamecommons/tabletop` (`deck`, `hand`, `zones`, `counters`, `dice`, `teams`, `playingCards`, `dominoes`, `tricks`, `trumps`, `auction`, `bidding`, `kitty`, `squareGrid`, `hexGrid`, `graphMap`) before writing your own helpers. `tricks` holds the rules
  of trick-taking: who must follow suit, who wins with or without trumps, and whose turn is next.
- `dominoes` makes a set, joins tiles to the ends of a line and adds the ends up. Give `line.tiles` to `chainLayout` in the presentation package.
- For two players who see everything, `search(duel, position, { budget, rng })` from `@boardgamecommons/tabletop` is the bot: you give it the moves, the
  next position and a score. `budget` counts positions, never time, so a replay plays the same move. Measure the busiest position before you set it.
- For a card game with more than 52 plain cards:
  - `playingCards.pack({ from: '9', copies: 2, jokers: 1 })` makes the pack. In a doubled pack both copies have one name, so nothing can say which
    was which: move one with `zones.move(z, card, to, from)`, and list each legal card once;
  - `trumps({ suit: 'H', top: ['X', ...playingCards.bowers('H')] })` reads the cards once trumps are known. Give it to `tricks`, and use its `suit`
    and never the printed one: the left bower follows trumps;
  - `bidding` says whose turn it is to call, what they may say and which bid stands. Name bids unlike cards, `4-H` and not `4H`, or `fuzz` reads a
    bid as a hidden card;
  - `auction` sells one thing at a time: open, once around, sealed or at a fixed price. While a sealed one runs, `projectView` must leave out every
    other seat's `sealedBids`, and you test that yourself: `fuzz` doesn't notice a bid that shows;
  - `kitty.seen(cards, owner, viewer)` is what `projectView` may show of a kitty. Set `reveal: true` on every call and every card played: others
    have seen it, so it can't be taken back;
  - in a doubled pack a card you hold may also be hidden in another hand. Return `hand.audiences(hands, stock, open)` from `secretAudiences` in
    place of `secretsFor`, and deal the next hand in a move of its own.
    `fuzz` does not cover a card that lies open while its twin is still hidden, because `open` drops the name. Test that yourself: at every
    position swap the hidden cards between their places, and check that every view stays the same.

## Check as you go

```
bgc sim <game folder> --seed 1 --json
bgc fuzz <game folder> --seeds 20 --json
```

## Done when

`fuzz` prints `{"leaks":0,"nondeterministic":0}`, `npm test` passes, and `sim` finishes with an outcome. Each fuzz problem
names a seed and a move: `bgc fuzz <game folder> --seed <n>` plays that match again while you fix it. Add a test to
`test/game.test.ts` for each rule you write. Next: `bgc-bots`.

## Headless checks and branches

- Use `rng.rngFor?.('deck') ?? rng` for shuffling, and separate names for dice and events.
  Use `reseed(planner)` for a search clone. Sample unknown cards from the player's information
  before search. A new generator cannot hide cards already stored in the state.
- Set `fairBot: true` to make a changed bot choice under a hidden-token permutation fail fuzz.
  The check uses the same seat, difficulty and planner seed for both positions.
- Put `intents` on the event. A public `{ kind: 'DealCard', to: seat }` can have a matching
  private event with `visibleTo: [seat]` and the card id. Mark the result `revealsHiddenInfo: true`
  (equivalent to `reveal: true`) even when dealing from a pre-shuffled deck.
- Use `const mid = await scenario(host, init, [['s0', opening]])` and
  `await scenario(host, mid, [['s1', reply]])` for each branch. Replay defaults to strict.
  Only use fast replay on trusted history. The new-action mode checks the last entry.
