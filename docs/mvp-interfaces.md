# MVP interfaces the acceptance checks use

`scripts/mvp-check` runs `checks/<ID>.test.ts`, one per P0 row in the product requirements (PRD §7), plus `A-1`
for the §9 Tier A gate. The checks touch only the surfaces below, so this page is the contract between
the checks and the code. Stack choices are recorded in ADR 0001. Change a surface here
and in the checks in the same commit, and say why in the commit message.

## Packages

| Path | Exports |
| ---- | ------- |
| `packages/core/src/types.ts` | `Game`, `MatchRecord`, `Frame`, `LogEntry`, `Action`, wire messages. Package subpath `./room` (`src/room.ts`): replay frames and what is run before a game's rules, for any code that holds a table |
| `packages/core/src/index.ts` | the types, plus `createRng(seed)`, `stateHash(json)` (SHA-256 of canonical JSON), `hostOf(game)`, `startMatch(host, {version, seats, bots, seed})`, `act(host, rec, seat, action)` → `{ok: true, rec}` or `{ok: false, error}`, `frameFor(host, rec, seat \| null)`, `playBots(host, rec)` (bot seats move until a human must act or the game ends), `replay(host, {version, seats, bots, seed}, log)` → `{state, hash}` (a move that no longer applies throws, with its `seq`), `admit(host, seats, {matches, moves, first})` → `{problems}`, each `{kind, message, seed, seq}`, and `describeProblem(p)`. A game made by `bgc init` has `test/game.test.ts`, an example `node:test` file using these |
| `packages/tabletop/src/index.ts` | `./physics` for disc simulation and replay keyframes, `deck`, `hand`, `zones`, `counters`, `dice`, `teams`, `search`, `ponder`, `playingCards`, `dominoes`, `tricks`, `trumps`, `auction`, `bidding`, `kitty`, `squareGrid`, `hexGrid`, `graphMap`, `importComponents({csv, images})` → `{components: [{id, image, fields}]}`; tests in `packages/tabletop/test/` |
| `packages/games/<hearts\|hex\|terraces\|go\|reversi\|chess\|xiangqi\|shogi\|draughts\|backgammon\|spades\|cribbage\|euchre\|five-hundred\|crokinole\|dominoes\|oh-hell\|bridge\|millrace\|gin-rummy>/src/index.ts` | default export: a `Game` |
| `packages/sandbox/src/index.ts` | `@boardgamecommons/sandbox`: QuickJS-Wasm worker pool that runs a game's rules with no I/O. Subpath `./realm` (`src/realm.ts`) is the same engine inside one thread, for hosts without worker threads |
| `packages/presentation/src/index.ts` | `@boardgamecommons/presentation`: shared table UI (`mount`, mirror, PixiJS stage, Adaptive Quality, sound). `./live-announcer`: a React-only polite live region (`LiveAnnouncer`, `LiveAnnouncerProvider`, `useLiveAnnouncer` and `createLiveAnnouncerController`). Subpath `./figures` (`src/figures/index.ts`): the figures alone, for a page around the game. `./recorded/*` (cards, wood, tiles, chips, dice): recorded sounds for `recorded()`. `./woods`: real woods for `veneer()`. `./men/*` (chess, draughts): pictures of men for `chessman()` and `draughtsman()`. `./faces/mahjong`: tile faces for `mahjongTile()`. `./faces/shogi`: characters for `shogiPiece()`. `./faces/xiangqi`: characters for `xiangqiPiece()` |
| `packages/runtime/src/stack.ts` | `@boardgamecommons/runtime`: `startStack({dataDir, budget?: {maxRooms, maxBundleBytes}, keepDays?, logLevel?})` → `{apiUrl, shellUrl, sandboxUrl, dataDir, sweep(), restart(), stop()}`; `restart()` keeps ports and storage, and a folder takes one host at a time. `exportHost(dataDir, file)` and `importHost(file, dataDir)` are `bgc host` (below). Subpaths `./api`, `./catalog`, `./health`, `./limits`, `./log`, `./players`, `./push`, `./quick-match`, `./retention`, `./room`, `./security` ship source for Worker bundlers; `./local`: what `local.json` holds |
| `packages/runtime/src/worker/` | all code that runs inside workerd (rooms); no `setTimeout`/`setInterval` |
| `packages/host` | `@boardgamecommons/host`: hosted Cloudflare Workers (`./api`, `./frames`), shipped as source. The API Worker runs rules itself (`src/rules.ts`): it needs `limits.cpu_ms`, and no sandbox binding |
| `apps/web` | `@boardgamecommons/shell`: `<Shell apiBase gameArt table localPlay account>` component (`.`): `account` is who is signed in (see *Players*), `gameArt(gameId)` is the picture shown until a game has drawn, `table` is a `TableInfo` the host already fetched and built stylesheet (`./shell.css`), and tables on this device (`./local`): see below |
| `packages/cli/src/main.ts` | `@boardgamecommons/cli`: `sim`, `bots`, `fuzz`, `replay`, `push`, `dev`, `init`, `rules`, `tutorial`, `host` (below) |

`hostOf` adapts a `Game` to the async host the kernel calls, so the same kernel runs in-process (CLI,
tests) and against the sandbox (rooms). The kernel validates the actor and seat before calling the game,
and always calls the game's `applyMove` for an illegal move so the game's own reason reaches the player.
Undo replays the log without its last entry; it is allowed only while the match has no `outcome`, only for the seat
that made that entry, never on an `abandon` entry, and only when the entry's `seq` is above `revealBarrierSeq`.
That number rises with each move that sets `reveal: true`, and with each one whose `applyMove` used `rng` (its log entry has `drew`), so no
undo crosses a roll or a draw. A version built with an older Kit never says `drew`, so its rolls can still be undone unless they set
`reveal: true`: publish it again with this Kit.

**Moves too many to list.** `allowsMove(view, seat, move)` is optional. A game without it behaves as it always has.

- A move is legal if `getLegalMoves` lists it, or if `allowsMove` returns `true`. It is asked only about a move that isn't listed, by a seat that is active.
- It gets a copy of the seat's view, never the state, so the same view always gives the same answer. A refused player still reads `applyMove`'s
  `error`, so that must say only what the seat can see. If `applyMove` refuses or throws on a move that was allowed, the player gets a fixed message.
- The kernel asks only about plain JSON of at most 64 values, with no text over 200 characters. A throw is a refusal. The move goes into the log as
  it was sent, so the game must refuse a field it doesn't know.
- `getLegalMoves` still returns at least one move for an active seat. The plain UI and random play use that list. Admission also plays some of the bots' own
  moves, and refuses a game that allows a listed move with an extra field.
- In a lesson, an unlisted move counts if it matches the step and the next step can still be played after it.
- The shell offers Confirm only for a listed move. It sends any other straight to the room, so the game's own UI must make sure the player means it.
- Each published version carries its own kernel (`callGame` is bundled into `rules.js`), so a host or page built before this runs such a game too,
  and `hostProtocol` stays 1. A game that uses it must be published with a `bgc` that has it.

**A question whose answerers are a secret.** `asking(state)` is optional. A game without it has the frames, log and room it always had.

- While it is true, every active seat is asked and must answer, such as all three who might claim a discard. A seat with nothing to choose has exactly one legal
  move, a pass, and the room makes it. So a game asks after every discard, never only when somebody could take it. Nothing may come of an answer, and
  no event may be given, until the last one is in. A seat's legal moves must not depend on what the others answer, and `handleAbandon` leaves the question as it was.
- Every frame has `asking: true`, and its `activeSeats` holds everyone asked. A seat is missing from its own frame alone, when it has no choice or has
  made it. A game shows its own player what they may do from `legalMoves`, and calls nobody else slow.
- An answer is kept by the room (`MatchRecord.held`), and `seq` and the log stay as they are. Its own player gets a frame with `answered: true`, and nobody else
  gets anything. Bots answer only once every player with a choice has. Then all the answers go in together, in seat order, as one entry of the log
  (`kind: 'answers'`). The entry's `seat` is the one its first public event names, or `''` when there is none. Everyone asked has `mine: true` on it.
- The room refuses every nudge with `ms: 0`, and nobody can undo. A clock that runs out plays for whoever was due, and tells that player alone: no other
  frame or log has the `turn-timeout`, and `timedOutSeats` neither gains nor loses a seat. The turn that comes of a question has a whole clock.
- When a player leaves, is expelled or never arrived, the question stays open for 8 seconds more, or until the clock runs out, whether or not their seat had a
  choice. No answer counts as a first move, and anyone asked who never arrived loses the seat.
- With no clock, everyone asked is marked as timed out after 7 days. Expelling one of them ends the question with bots' answers for whoever hasn't given one,
  and takes the seat only if its player had no page open in all that time.
- What it can't hide: a pause says that some player, and not a bot, has a choice. With one other player at the table, the wait is theirs. A bot thinks only once
  the last player has answered, so one that takes long says that a bot had a choice: keep `computeBotMove` quick for an answer. The view,
  `getLegalMoves`' refusals and `applyMove`'s `error` stay the game's to keep clean. The whole log is public once the match is over, as in every game, and has every answer.
- The kernel is in each version's `rules.js`, but the room does the rest, so a host built before this shows who is due. `hostProtocol` stays 1.

**Teams and shared wins.** Each is optional, and a game without them has the frames, log and state hash it always had.

- `teams(state)` returns `{seat: name}`. It is public: every frame carries it as `frame.teams`, so a game with hidden sides leaves them out.
- What a team knows goes through `visibleTo`, `secretsFor` and `secretAudiences`, as any shared secret does, and the leak fuzzer checks it.
- `teamChat(state)` returns the seats that may write to their team alone now. Their frames have `teamChat: true`.
- A team that wins has all its seats in `outcome.winners`; `outcome.teamScores` is `{team: number}`.
- `outcome.together` is `{won, level?, levels?}`, for a table that plays against the game: every seat is in `winners`, or none. Admission refuses anything between.
- `teams.split`, `teams.side` and `teams.outcome` in `packages/tabletop` build these.
- `packages/core/test/corpus.json` holds whole matches of the reference games, recorded before this. `replay-corpus.test.ts` replays them to
  the same hashes and frames, so a change to the contract can't change a game that is already out. Add to it; never record it again.

## Game package

A directory with `bgc.json` (`{id, name, version, rules, ui?}`; `rules` is the TypeScript entry,
`ui` an HTML entry for the game frame) and its sources. Rules import only `@boardgamecommons/core` and
`@boardgamecommons/tabletop`. `bgc push` bundles rules with esbuild into one script for the sandbox, and
the UI into the game-frame bundle: `ui/main.ts` and the `.tsx` it imports, with imported `.wav`, `.mp3`, `.ogg`
and `.webm` files inlined as `data:` URIs; the version id is `id@semver+<sha256 of the bundles>`.

Game UIs use ADR 0005's stack (React 19, Base UI, Motion, `@dnd-kit/core`, Howler.js, PixiJS v8), as
`packages/cli/templates/cards/ui/` does: a semantic presentation model that a PixiJS stage, a Compatibility
(2D canvas) renderer and an accessibility mirror of real buttons all read. The mirror's buttons carry the hooks the
checks use (`data-move-index`, and per game `data-cell` and the like); `.stage[data-renderer=pixi|compat]` says
which renderer drew. The template and every Reference game import the shared table UI from `@boardgamecommons/presentation`.

The story of a finished game: the shell sends a game frame `{t: 'story', frame}`, and it answers `{t: 'story', story, picture}`
with a `GameStory` (`how`, `turns`, `best`) and a PNG of the final board, at most 2400 px a side. It never asks the frame on the
table, which has held names and a hand: `apps/web/src/story-frame.ts` opens the game's page again for each question, in a shadow
root, and refuses while the page has a frame outside one, so the shell never hands it names or a hand, or a way to a frame that has them.
Two frames of a game written to cheat can still pass text by moving the page's shared `history.length`. The `frame` is `storyFrame()` of the
host's `replay/frame` with no seat, so it holds no private event and no name, and a game with `publicReplay: false` is never asked.
A game on an older Kit doesn't answer. `story.ts` asks and checks the answer; `share-image.ts` makes the image to share.
Both load as `story-kit.js` when a game ends. The table's own frame and a device table's rules frame sit in shadow roots, so a page
finds the first as `[data-testid=game-holder]` and only a Playwright locator finds the `iframe` in it. `<Shell moreGames>` gives the
end-of-game screen its `Something else` link; a shell without it shows none.

Move shapes the checks rely on: Hearts cards are strings like `"QS"`, `"10H"`; Hearts passes one card per
move (`{kind: 'pass', card}`), plays are `{kind: 'play', card}`, and played cards appear in log events.
Terraces turns are `{kind: 'place', ...}` (no reveal) then `{kind: 'draw'}` (reveals the drawn tile to its
owner only). Hex is two seats, 11×11 unless its `size` option says otherwise, with the swap rule.

Options: `Game.options` lists what a table may change, each a `switch`, a `range` or a `choice` with an `id`, a `label`, a
`default` and, when only some tables may change it, the `seats` counts that may. `bgc push` sends the list with the version.
A table keeps the value of every option, so a replay is set up the same way even if a later version changes a default; the
rules get them all as `setup`'s `options`. Tables, links and replays name only what differs from the defaults
(`changedOptions`: `[{id, label, value, text}]`). Tests play every value, except that a range of more than 8 is played at its
default and its two ends; "every pair of values" below means those. A version published without options has none, and its tables play as before.

AI disclosure (C-7): `bgc.json` must carry `"ai": {"art", "audio", "text", "code"}`, each `none`, `assisted` or `generated`. `bgc push` refuses a missing or bad field before upload, and `POST /api/v1/publish` answers 400 with the same `bgc.json: …` message; `GET /api/v1/versions/:id` returns `ai`.

Optional `bgc.json` fields (new fields are always optional, so a newer `bgc` reads an older file; ticket 66):
`hostProtocol` (the Host protocol the frame speaks; a published bundle without it declares the Kit's, now 1),
`licence` (the game's SPDX id) and `assetLicences` (an SPDX id for each asset licence), and `botDifficulty`
(`true` when `computeBotMove` plays its fourth argument, `easy`, `normal` or `hard`, differently; only then does a table offer the choice). `bgc init` writes `MIT`, `["CC0-1.0"]` and `1`.
A hosted host refuses licences outside ADR 0006 (c).

## CLI

All commands take `--json` and then print one JSON line last.

| Command | Prints |
| ------- | ------ |
| `sim <game\|dir> --seed <s>` | `{outcome, hash, moves}`; same seed, same output |
| `bots <game\|dir> --matches <n> [--bot random\|mcts]` | `{matches, completed, deadlocks, ms}`; a game with options plays every pair of values at least once, so `matches` can be more than `<n>` |
| `fuzz <game\|dir> --seeds <n>` | `{leaks, nondeterministic}`; the runtime's admission rules (ADR 0004) over `n` whole games, and at least one for every pair of option values; exits non-zero if either is above 0. Each problem prints as `seed <n>, move <seq>: …`, and `--seed <n>` plays that one match again, with the same options |
| `replay <dir> <table link> [--registry <apiUrl>]` | `{version, moves, hash, matches, divergedAt, error}`: a finished table's log replayed on the local rules; `divergedAt` is the first move that no longer applies, or `final` when every move applies but the final state differs; exits 1 unless `matches` |
| `push <dir> --registry <apiUrl>` | `{versionId, link, linkToken}`; refuses to overwrite an existing version; when `<dir>/rules.json` exists, runs `rules check` first and exits 1 on any problem (C-6) |
| `--option <name>=<value>` on `sim`, `bots`, `fuzz` and `dev` | plays with that option changed; repeat it for more. Refused with a sentence that names the option when the game has no such option or value |
| `dev <dir> [--seats n]` | `{tableUrl, studioUrl, learnUrl?}`. Starts a Reference host until Ctrl-C. `tableUrl` opens a hosted table. `studioUrl` offers on-device practice and lesson import. A game with a tutorial also has a `learnUrl` |
| `init <name> [--template cards\|grid\|bluff] [--csv <file>]` | creates a pushable game from a template; `cards` takes a CSV (images from `images/` beside it), with the template's table in `ui/` and the presentation stack in its `package.json`; copies the agent skills to `.agents/skills/` and `.claude/skills/`, writes `AGENTS.md` naming the upstream PixiJS skill, and writes a `rules.json` locked for `<name>` (C-6) |
| `rules lock <dir>` | validates `rules.json` against `packages/cli/schemas/rules.schema.json`, refuses unresolved `[NEEDS DECISION]` cards, writes `status: "locked"` and `lockedSha256`; prints `{ok, locked, unresolvedDecisions, lockedSha256, problems}` |
| `rules check <dir>` | the same output; exits 0 only when valid, locked, unchanged since the lock, with no unresolved card and a `gameId` that matches `bgc.json` |
| `tutorial draft <dir>` | `{ok, steps, endings, problems}`. Checks a bot opening at the minimum player count and writes a new `tutorial.json`. Refuses to overwrite an existing file |
| `tutorial check <dir>` | `{ok, steps, endings, problems}`: plays `tutorial.json` every way a learner may on the rules as they are now; exits 1 when a step no longer plays. `push` and `dev` run it too, and ship the file as `assets/tutorial.json` |
| `tutorial show <dir> [--step <n>]` | `{step, view, active}`: the learner's view at a step, and each active seat's legal moves, for writing the next one |
| `host export <data folder> <backup file>` | `{tables, bundles, rooms}`; a stopped Reference host's catalogue, bundles and rooms in one new file, readable by its owner only; refuses a folder in use and a file that exists |
| `host import <backup file> <new data folder>` | the same counts; fills an empty folder that `startStack` then plays on from; refuses a damaged file and one from a newer Kit. `docs/runbook.md` says when to use both |

## HTTP API (under `apiUrl`)

| Route | Result |
| ----- | ------ |
| `POST /api/v1/publish` `{manifest, files: {path: base64}}` (the manifest carries the game's `minSeats` and `maxSeats`, and its `options`, which `push` reads from the rules) | `{versionId, link, linkToken, admission: {matches, moves}}`; 409 if that `id@semver` already exists (versions are immutable; esbuild strips comments, so content alone cannot tell a re-push apart); 413 over `maxBundleBytes`; 422 `This version did not pass admission (n problems): …`, listing every problem with its seed and move when the rules leak, are nondeterministic or get stuck in admission (R-7, ADR 0004), and nothing is stored |
| `GET /api/v1/health` | 200 `{ok, catalogue, room, rules}` when a table could be played now, 503 with the same body when not; `rules` is null when the room did not answer. An answer stands for 10 seconds |
| `GET /api/v1/versions/:versionId` | `{versionId, ...}` |
| `POST /api/v1/versions/:versionId/revoke` | stops live tables on it (`{t: 'revoked'}` then close) within 10 s; later joins and tables get 410 |
| Hosted host only (ticket 63): `POST /api/v1/designers` `{name}` with the admin secret as `Authorization: Bearer` | 201 `{designerId, token}`; the token is shown once and only its hash is kept. `POST /api/v1/designers/:id/withdraw` withdraws it. On the hosted host, publish and revoke need `Authorization: Bearer <Designer token>` (401 without, 403 for another Designer's game; the admin may revoke anything), and publish refuses `licence` or `assetLicences` outside ADR 0006 (c) with 400. Both hosts refuse a `hostProtocol` they don't speak with 400 |
| Hosted host only (ticket 72), admin: `GET /api/v1/status`; `POST /api/v1/limits` `{monthlyTables?, testersPerLink?, rates?, keepDays?}` | `{protocols: {spoken, live, missing}, monthlyTables: {limit, started}, testersPerLink, rates, keepDays, lastSweep: {started, finished, removed: {<kind>: n}, failed} \| null, counters: {<UTC day>: {failedMoves?, refusedMoves?, slowMoves?, reconnects?, refusedJoins?, unwrittenNotes?}}}`: a deploy must not go ahead while `missing` is non-empty. New tables past the month's limit (500 until set) get 429, and new testers past the link's limit (50 until set) get 403. `rates` holds the visitor limits below; send only the numbers to change, such as `{"rates": {"tables": {"browser": 40}}}`. `keepDays` holds how many days each kind of player data is kept (`docs/runbook.md`), changed the same way: `{"keepDays": {"chat": 7}}`. `finished` is null while a sweep has more to do |
| `GET /api/v1/tables?visibility=public[&gameId=]` | leaves out tables a block keeps the caller from (see Blocks); `{tables: [{tableId, gameId, gameName, seats, humanSeatsTaken, botCount, openHumanSeats, hostNickname, turnSeconds, changedOptions, created, joinUrl}]}`: open, unfinished, unrevoked public tables for games cleared under their current name, newest first; a table appears once its host is seated, for 24 hours; 404 without `visibility=public` |
| `POST /api/v1/games/:id/listing` `{listed}` | host admin only: `{gameId, listedName}`; clears the game for public tables under its current name, or takes it off. A later version with another name is not listed |
| `POST /api/v1/tables` `{linkToken, seats, bots: [seatIndex], botDifficulty?, options?, turnSeconds?, visibility?, nickname?}` | 400 (`NAME_REFUSED`) for a `nickname` the join would refuse, before a table is made; `{tableId, joinUrl, visibility, botDifficulty}`; `normal` for a game without `botDifficulty`; `options` is `{id: value}`, holds only what to change, and gets 400 naming an unknown option, a value out of range or one that seat count can't change; `visibility` defaults to `private`, 403 (`PUBLIC_LISTING_NOT_ALLOWED`) if `public` on an unlisted game; uses the link's latest version; 400 outside the game's seat range; 429 past `maxRooms` |
| `GET /api/v1/links/:linkToken` | `{name, versionId, minSeats, maxSeats, botDifficulty, options, publicListed, playing, openTables}` for the game landing page; `playing` is how many people had a public table of this game on show at its last move, over tables with a move in the last five minutes, or `null` below three; 404 for an unknown link |
| `POST /api/v1/links/:linkToken/play` `{nickname, testerId, pace, figure?}` | "Play with people". `{tableId, seat, token, nickname, gameName, opened, again?}`: a seat at the oldest public table that waits at this pace, or at a new one (`opened`). See "Play with people" below. 400 without a `testerId` or with a `pace` other than `live` or `slow`; 403 (`PUBLIC_LISTING_NOT_ALLOWED`) for a game not cleared; 409 (`ALREADY_SEATED`, with `openTableId`) when the player waits at a table through their account; the refusals of `POST tables` and of `join`, except the limit on testers |
| `GET /api/v1/tables/:id` | `{tableId, versionId, phase, ranked: false, visibility, seats, changedOptions, openTableId}`; `linkToken` too unless the table is public or a rematch of a public one, and then `rematchTableId` is only for its players; `openTableId` is another table with room when this one is full; `pace` is `live` or `slow` at a public table for two people or more, else `null`; `phase` is `waiting` (two or more human seats, not all joined), `live` or `ended`; `rematchOf` is the first 8 characters of the id of the table this is a rematch of, enough for a browser to know its own seat there and not to open that table, or `null`; `session` is `{games, wins}`, the games finished in this row of rematches and each seat's wins, or `null` before the first ends; an ended table adds `{winners, scores, moves, endedAt, durationMs}`; with a seat token as `Authorization: Bearer`, also `seat`, the seat it holds, or `null` once a bot or another device has it, and `linked: true` when that seat is in a player's account |
| `POST /api/v1/tables/:id/join` `{nickname, figure?, from?, guest?}` | `{seat, token}`; at a rematch, `from` is the player's seat token at the finished table, and gives them the seat kept for them; a seat in a player's account stays in it, and each of that player's browsers gets its own token this way, unless `guest: true` leaves the new seat out of the account; 409 (`ALREADY_SEATED`) when a guest has it already; 409 (`SEATS_KEPT`) for anyone else while the only seats left are kept, which is for ten minutes after the rematch opens; `figure` is one of core's `FIGURE_IDS`, and any other is passed over, so that a newer browser can still sit down; 400 (`NAME_REFUSED`) for a name the filter refuses; 403 (`TABLE_UNAVAILABLE`) when a block keeps this player from someone at the table; the last player to join starts the match; 403 once the link has all its testers (50 unless the host admin set another number), which counts private tables only and refuses nobody at a public one; 409 if the table is full or the host just started it with bots; 410 if revoked; 422 if the match could not start, which leaves the seat open |
| `POST /api/v1/tables/:id/chat-settings` `{token, filter?, reactionsOnly?}` | the new `{filter, filterLocked, reactionsOnly, voice?}`, also sent to every socket; 403 for anyone but the table's host, 409 for `filter: false` at a public table or its rematch |
| `POST /api/v1/tables/:id/voice` with the seat's token as `Authorization: Bearer`; a form with `file` and `note`, `{id, levels, screams}` as JSON | a voice note, see "Voice notes" below. `{}` once the table has it, or `{cut: [[from, to], …]}`, when the refused words are in seconds; 400 for a note that can't be read or is too long, 403 for non-seat, 404 where the host takes none, 409 with reactions only, 413 over 512 KB (1,200 KB as WAV), 415 for a file that is no WebM, Ogg, MP4 or WAV, 422 when it is refused as a whole. 408 when it takes over 15 seconds to arrive, and 429 with two from this seat in hand. After 408, 429 and 503 it can be sent again |
| `GET /api/v1/tables/:id/voice/:messageId` with the seat's token as `Authorization: Bearer` | the recording; 403 for anyone who is not a player at this table, someone watching included; 404 once it is gone |
| `POST /api/v1/tables/:id/block` `{token, seat, testerId}` | `{id, seat, released?}`; blocks the player who took that seat, for the browser `testerId` names; `released: true` when this table still waited, so the blocker's seat was given up; 400 for your own seat, 403 for non-seat, 404 for a seat nobody took, 409 if that player's browser sent no id |
| `GET /api/v1/blocks` with `x-bgc-tester` | `{blocks: [{id, nickname, created}]}`, newest first |
| `DELETE /api/v1/blocks/:id` with `x-bgc-tester` | `{id, removed: true}`; 404 unless that browser made the block |
| `POST /api/v1/tables/:id/message-reports` `{token, messageId}` | 201 `{messageId, sent}`; the host keeps its own copy of that chat message and up to ten before it, only ones the caller was sent; 400 for your own message, 403 for non-seat, 404 once the message is gone, 429 after 5 in 10 minutes |
| Hosted host only, admin: `GET /api/v1/message-reports` (`?before=<id>` for older ones) | `{reports: [{id, tableId, by, reported, messageId, messages, seatNames, seq, submitted, recorded}]}`, newest first, 100 at a time. `recorded` is true when the host kept the reported voice note's recording, at `GET /api/v1/message-reports/:id/recording`. Not shown to the game's creator |
| `POST /api/v1/tables/:id/start` `{token}` (or `Authorization: Bearer`) | `{seq, bots}`; the host of a waiting table starts it now, with bots in its open seats. The host is whoever holds the first seat no bot has; 403 for anyone else, 409 once the match has started, 410 if revoked |
| `POST /api/v1/tables/:id/rematch` `{token, swap?}` | `{tableId, joinUrl, swapped}`; keeps each player's seat for them, or with `swap: true` moves everyone round one seat, bots too (whoever opens the rematch first decides); finished tables only, creates or joins the linked rematch table and broadcasts `{t: 'rematch', tableId, initiatedBy, swapped?}`; 403 for non-seat, 409 while unfinished, 410 if revoked, 429 on room or monthly cap |
| `POST /api/v1/tables/:id/leave` `{token}` | seated player leaves the table and hands their seat to a bot, or opens it again at a public table that still waits (`released: true`); 403 for non-seat, 410 if revoked |
| `POST /api/v1/tables/:id/expel` `{token, seat}` | seated player expels a timed-out opponent seat into a bot, or one that has been due to move for 7 days on a turn with no clock; 400 if `seat` missing, 403 for non-seat, 410 if revoked |
| `POST /api/v1/tables/:id/reclaim-token` `{token}` (or `Authorization: Bearer`) | `{seat, reclaimToken, code, reclaimUrl, expiresAt}`; 15-minute single-use seat recovery link and 6-character code; 403 for non-seat, 409 (`SEAT_LINKED`) for a seat in a player's account, 410 if revoked |
| `POST /api/v1/tables/:id/reclaim` `{token, testerId?}` or `{code, testerId?}` | `{seat, token, nickname}`; redeems a recovery token or 6-character code and disconnects the prior session; the seat then belongs to the browser `testerId` names; 400 if both missing, 403 if invalid, used or expired, 410 if revoked |
| `POST /api/v1/tables/:id/seats/:seat/reissue` `{token}` (or `Authorization: Bearer`) | `{seat, nickname, reclaimToken, code, reclaimUrl, expiresAt}`; table host (`s0`) rotates another human seat's token, disconnects them and issues a recovery link; 400 for bot seat, 403 if not `s0`, or for anyone at a public table or its rematch (`PUBLIC_TABLE`), 404 if unoccupied, 409 (`SEAT_LINKED`) for a seat in a player's account, 410 if revoked |
| `POST /api/v1/tables/:id/abandon` `{token}` | marks the caller's seat as abandoned (`handleAbandon`); 403 for non-seat, 410 if revoked |
| `POST /api/v1/tables/:id/forget` `{token}` (or `Authorization: Bearer`) | `{seat, name, messages, subscriptions}`; at any table, in play or over: the caller's name becomes `name` (`Seat 1`), and their chat there disappears for everyone and their push subscriptions are deleted, at once. The chat can still be reported for 7 days, then it is deleted. After the host reissues a seat, its new holder can't remove what was said before. The seat and its token go on working. Blocks and message reports stay for their own period; 403 for non-seat |
| `GET /api/v1/push/vapid-public-key` | `{publicKey}` for browser `PushManager.subscribe` |
| `PUT /api/v1/tables/:id/push-subscription` `{token, subscription, warnLowTime?}` | `{ok: true, tableId, seat, warnLowTime}`; registers or updates a Web Push subscription bound to the caller's seat token (400 on invalid subscription, 403 for non-seat, 410 if revoked) |
| `POST /api/v1/tables/:id/push-subscription` `{token, subscription, warnLowTime?}` | alias of `PUT /api/v1/tables/:id/push-subscription` |
| `DELETE /api/v1/tables/:id/push-subscription` `{token, endpoint?}` | `{ok: true, deleted}`; removes one endpoint (or all endpoints for that seat when `endpoint` is omitted); 403 for non-seat |
| `POST /api/v1/tables/:id/push-test` `{token, endpoint?}` | `{ok: true, sent, removed, failed}`; dispatches a test Web Push alert to the caller's seat; 403 for non-seat, 410 if revoked |
| `GET /api/v1/tables/:id/ws[?token=]` | WebSocket: `ClientMessage` in, `ServerMessage` out; sends a `frame` on connect, or, while the table waits for players, `{t: 'lobby', lobby}` now and on each change until the first `frame`. Omit `token` for a spectator connection (`seat: null`, public frames only; 403 for an invalid `token`, 404 if table unknown, 410 if revoked). Out-of-band chat and reactions stay outside `MatchRecord` (so they never affect replay hashes): clients send `{t: 'chat', text, clientMessageId}` (at most 280 chars) or `{t: 'reaction', reaction}` (`thumbs-up\|suspicious\|clap\|laugh\|shrug\|alert`), and rooms send `{t: 'chat', message}`, `{t: 'chat-history', messages}` (last 100), `{t: 'chat-settings', settings: {filter, filterLocked, reactionsOnly}}` (to all on a change, and to a seat on connect unless they are the usual `{filter: true, filterLocked: false, reactionsOnly: false}`; they carry `voice: true`, and always go out, on a host that takes voice notes), `{t: 'reaction', event}`, and `{t: 'rematch', tableId, initiatedBy}`. Hands, presence and figures: see below |
| `GET /api/v1/tables/:id/public-frame` | Spectator frame. Games may expose public `tableBallot` choices during a simultaneous vote. |
| `POST /api/v1/tables/:id/ballot` `{key, votes: [{token, choice}]}` | `{seq}`. `key` is the `tableBallot.key` from the public frame; spectator frames carry only the ballot title and choice labels. Submit a zero-based choice per eligible human seat in one commit. Every remaining human seat needs a token from this table. An incomplete or invalid batch changes nothing. A ballot whose key no longer matches the table, including after an undo, returns 409. |
| `GET /api/v1/tables/:id/log` | `{log: [{seq, seat, events, clientMoveId}]}`, public events only |
| `GET /api/v1/tables/:id/replay` | finished tables only: `{version, seats, bots, seed, options?, log, finalHash}`; 403 if the game sets `publicReplay: false`, 409 while the match is still in play, 410 once its version is revoked (on the hosted host the admin still gets it) |
| `GET /api/v1/tables/:id/replay/frame?move=<n>[&seat=<seatId>]` | finished tables only: `{moveIndex, totalMoves, frame}` reconstructed inside the rules sandbox with `legalMoves: []` and `canUndo: false`; 400 on bad `move` or `seat`, 403 if `publicReplay: false`, 409 while in play, 410 once revoked |
| `POST /api/v1/tables/:id/reports` `{token, category, note, seq?}` | 201 `{id, tableId, seat, category, seq, submitted}`; `category` is `rules\|display\|softlock\|other`, `note` up to 1,000 chars; 400 on invalid fields, 403 for non-seat, 429 after 5 reports in 10 minutes |
| `POST /api/v1/waitlist` `{contact, tier}` | 201 `{ok: true, tier}` for a valid email and `creator_pro` or `host_pass`; 400 otherwise |
| `GET /api/v1/qr?data=<text>` | SVG QR code (`image/svg+xml`) for `data`; 400 if `data` is missing or over 2000 characters |
| `GET /api/v1/games` | 404: there is no public index in Phase 1 |

**Play with people.** The Catalog finds the seat, or adds a table and takes its first seat, in one step with nothing awaited in between, so
people who arrive together share tables. It passes over private tables, changed options, tables a block keeps the player from, and one made
by hand less than a minute ago whose maker has yet to sit. A second press gives the same seat and token back (`again`), also when the match
has started since, until the player has opened it. A table whose room was never made, because the host stopped, is dropped on the way.

Every public table for two people or more has a `pace`, in `GET tables/:id` and in `LobbyState`. One made by hand keeps its own seats and turn
clock, and counts as `slow` from a clock of an hour up. One opened here has the fewest seats the game plays with (two at least) and the turn
clock below. All of them have the other rules (`packages/runtime/src/quick-match.ts`):

| | `live` | `slow` |
| - | ------ | ------ |
| Turn clock | 2 minutes | 1 day |
| First move, for a player who isn't at the table | 1 minute | 1 day |
| While it waits, a player whose page has been gone this long gives way to the next arrival | 2 minutes, or 15 with alerts on | never |

- While it waits, `leave` opens the seat again and answers `released: true`; no bot takes it. A page still open there gets
  `{t: 'revoked', kind: 'released'}`. Chat is refused until the match starts, or what one player said would seem the next one's.
- `LobbyState.host` is the first player seated, who may `start` the match with bots. They can't remove anyone who hasn't timed out, or make a
  link to anyone's seat.
- A block made by somebody who waits gives up their seat at every table where they wait with that person.
- When a clock runs out on somebody who has made no move and has no page on show, a bot has the seat from then on. Somebody who is there gets
  the ordinary clock, and the ordinary timeout.
- While it waits, players with alerts on and no page on show get a push of kind `seated` when more people sit there than they were told of
  since they last looked, and `started`, or `turn` if they are due, when the match begins.

**Blocks.** A block is between two browser ids (`testerId`), which is all the host knows a guest by: clearing
the browser's storage escapes it, and so does joining with no `testerId`. It works both ways and covers tables strangers can find and their rematches, never a private link.
A browser stands for whoever is signed in there too, on both sides, so sitting down as a guest is no way round a block.
`Catalog.keptApart(testerId, tableId)` is the one test; anything that seats people together must ask it. A `GET` names its browser in
the `x-bgc-tester` header, never in the address. With it and the token of a seat at that table, `GET tables/:id` adds `blocked: {seat: block id}` for the caller's own blocks.
No answer carries another player's id. Muting is not the host's business: the shell keeps it in the browser, for that table.

**Players.** A platform with accounts binds the hosted host's `PlayersEntrypoint`, the only way to name a player (ADR 0009). No public path
leads there. Every id is the platform's own, random, 16 to 128 letters, digits, `-` or `_`, and never used again once ended.

| Call | Answers |
| ---- | ------- |
| `claimSeats(playerId, deviceId, [{tableId, token}], testerId?)` | `[{tableId, result}]`: `linked`, `not-held`, `other-player`, `other-seat` (the player has another seat there) or `ended` |
| `seatsOf(playerId, cursor?, deviceId?, testerId?)` | `{seats, next}`, the newest tables first |
| `openSeat(playerId, deviceId, tableId, testerId?)` | `{seat, nickname, token, gameName}`: a token of this browser's own, in place of its last. `null` when the player has no seat there that a person plays |
| `releaseSeat(playerId, deviceId \| null, tableId, testerId?)` | The seat as a guest's, held by the browser that asked, or by nobody |
| `endDevice(deviceId)`, `endPasskey(hash)`, `forgetPlayer(playerId)` | `{finished}`. Ask again until it is true. A call that arrives later with an ended id is refused |
| `endedIds(kind, cursor?)`, `linkedPlayers(cursor?)`, `endAllDevices()` | For a restore: see `docs/runbook.md` |

- Up to 10 browsers hold one seat, each with its own token. The host keeps only the hash of each. Ending one closes its sockets with 4403
  `signed-out`. Linking a seat closes every socket at it with 1012, and those whose token still opens the seat connect again.
- A player's frame carries `rev`, the number of the room's last action, which only goes up. A `move` or `undo` may name the `rev` it was made
  on. If that seat has acted since, nothing is applied and the answer is the board as it is now, `{t: 'frame', frame, dropped: clientMoveId}`,
  with no error. Without `rev` it is judged as before.
- `<Shell account={{name, openSeat}}>` offers `Playing as <name>` and `Play as guest`, and asks `openSeat(tableId)` before it asks a player to sit
  down. `account="checking"` waits. The shell never links a seat itself: it dispatches `bgc:seat-saved` with `{tableId, token, guest, linked}`, and
  the platform claims the seat unless `guest` or `linked` is set. A signed-in player's recovered seat has `guest`.

**Hands.** A seat sends `{t: 'touch', at}`, `{t: 'knock', at}` or `{t: 'wave'}`, and every other socket gets `{t: 'hand', seat, hand}`. `at` is `{on}`,
the name of a thing on the table (its kind, then a number, a place or a seat: `bag`, `crate:3`, `cell:6,-3`, `trick:s1`), or `{x, y}` on the bare table from that player's own side, where 1 is the
edge; `null` takes a touch away. The room builds the message again from those fields and refuses anything else with an `error`. It
passes a hand on without waiting for the moves in its queue, and never stores or logs one. Past 20 touches in 2 seconds, or 5 knocks and waves in 4,
the rest are dropped without an answer, except the `null` that takes a hand away. Send a moving finger about every 150 ms. A game must send only what everyone can see: the room can't tell a private card's name from
another. A screen ignores a name that isn't on its own table, and forgets a hand it hasn't heard from for a few seconds.

**Shake, high five, nudge.** A seat sends `{t: 'shake', power}` (0.35 to 1), `{t: 'raise', hides?: seats}` or `{t: 'nudge', to: seat}`. Every socket hears what came of it as a
`hand`, the sender's too: `{t: 'shake', power, seed}`, where every screen makes the same rattle from `seed`; `{t: 'raise'}`; `{t: 'five', with: seat}` when another hand
went up in the last 6 seconds and neither player `hides` the other (muted or blocked, never passed on); or `{t: 'nudge', to}`. A shake is a picture only: it changes no state, and every piece ends where it was. The room says no with
`{t: 'rest', what, ms}`, to the sender alone: the table rests 8 seconds after any shake and a player 20 after their own, two hands up in 10 seconds are
enough, and a nudge goes only to a player who has been due for 8 seconds, once a turn whoever sends it (`ms: 0` when there is none to be had this turn). They
also count with knocks and waves, 5 in 4 seconds. The room saves when the table was last shaken and by which seats, and which turns had a nudge, but not who
sent it, so that a room that sleeps doesn't forget. That goes with the table's other data. A screen drops these from a muted or blocked player, and
others' shakes with `shakes: false`. With `shareTouch: false` moving the phone shakes nothing, but the buttons still work, since a press is a choice. A game says
`{t: 'gestures'}` to the shell when it calls `onHands`. Without that the shell shows no buttons and passes none of these on, because a game built with an
older Kit would take each for a wave.

**Presence.** `{t: 'presence', absent: {seat: 'away' | 'offline'}}` names each player who came to the table and isn't looking: `away` when all their pages
are hidden, `offline` when none is connected. Everyone else is here, but for someone who joined a moment ago and has yet to open the table. It goes to all on a change, and on connect only when there is somebody to
name. A page says `{t: 'presence', status: 'here' | 'away'}` when it is shown or hidden. A bot's seat has no presence, whatever was
last said of it. A reload is a moment offline, and a phone that loses its signal is offline only once its connection is given up.
Send it no more than every 2 seconds, and last what is true. Past 6 changes in 5 seconds from one seat, the table hears how it stands only
with the next message from anyone once those seconds have passed.
A turn alert or low-time warning goes to a player who is away as well as to one who is offline.

**Figures.** `figures: {seat: figure}` stands beside `seatNames` on a frame and a lobby, with only the seats whose player chose, and is left
out when nobody has. `figureOf` gives the figure for any seat. A player chooses when joining, or later with `{t: 'figure', figure}`, up to 5 times
in 10 seconds. The choice goes when a bot takes the seat, the host passes it on, or the player's name is removed. A rematch keeps the figure each
player showed, chosen or not, so a seat swap changes nobody's.
The shell keeps a player's choice in this browser (`bgc:figure`) and sends it at each table they join. A table on the device reads it from there.

**Team chat.** `{t: 'chat', text, clientMessageId, to: 'team'}` goes to the sender's team alone, and arrives with `message.team`. The room asks the
game whether that seat may, and refuses with an `error` if not: it never sends the message to everyone instead. It keeps who a message was sent
to, so a rival's or a spectator's `chat-history` leaves it out. So does that of a player who opens a link the host made for a seat: what the
team said before then was for the player who had it. No log, replay or push text holds any chat.

**Word filter.** Names and chat holding a word in `packages/runtime/src/filter-words.ts` are refused, not starred out. It is on at every
table; only the host of a private one can turn it off. It knows strong words in about 20 languages.

**Chat checker.** Off unless the hosted host has a `CHAT_CHECK_KEY` secret (or `startStack` is given `chatCheck`). It then sends each chat
message that passed the word filter, with the four before it (for a message to everyone, only others to everyone) and nothing about who wrote them, to TypeSafe, and refuses what that finds
hateful, threatening, cruel, sexual or obscene. It is never sent anything said while the filter was off, or by a seat's owner before
this one. It follows the word filter's switch. If it fails, or takes more than 1.5 seconds, the
message goes out. It never holds up a move. Names are checked by the word filter only. `packages/runtime/src/chat-check.ts` holds the
questions and how sure it must be; `node scripts/compare-chat-checkers.ts jev` measures them.

**Voice notes.** Off unless a host has something that writes recordings out: a `TRANSCRIBE` service binding on the hosted host, or
`startStack({transcribe})`. It gets the recording as a POST with its type, and answers `{seconds, words: [{text, from, to}]}`. Such a host's
`chat-settings` carry `voice: true` and go to every seat on connect. A note goes to the whole table. The host makes the words itself, and
the word filter and then the chat checker read them before anyone hears the note. For a refused word the answer says only when it is: the
page puts a scream there and sends the note again under the same `id`, and the host starts from nothing. A note with more than half its
words refused, or that the checker refuses, isn't sent. At a table with the filter off nothing is refused. A note that can't be written out isn't sent. What isn't sent is
never saved, but for the hash of a refused recording with the answer it got, so that sending it again can't have it misheard. A seat has 15
recordings written out a minute, refused ones too. A page may claim a scream only for a cut it was asked for; reports hold every word
heard, under a scream too. A note with no words in it isn't sent at a table strangers can find. The message arrives as `{t: 'chat', message}`, with the words in `text` and
`voice: {seconds, levels, words, screams}`, where a null word is a scream; someone watching gets the words alone. Writing out happens outside
the room's queue, so it holds up no move. Once a recording is gone the message is only its words. A table keeps 24 MB of recordings,
shared evenly between its seats, and past its share a seat's oldest go once they are 10 minutes old. `packages/runtime/src/voice.ts` has the rest.

**Visitor limits (hosted host only).** Each action counts by browser, by address and by game link, in a window of `seconds`
that opens at the first call. A call past any of the three gets 429 with `Retry-After`, `code: 'RATE_LIMITED'`, `resetsAt` and a
sentence for the player; on the socket, chat and reactions get the sentence as `{t: 'error'}`. The host admin and Designer tokens are
exempt. The actions are `tables` (rematches too), `joins`, `chat`, `reactions`, `voice`, `reports` (of messages too), `blocks`, `feedback`, `waitlist`, `recovery` and `forgets`;
`packages/runtime/src/limits.ts` holds the starting numbers. The browser is the `testerId` it sends, or the seat it plays. An
address is stored only as a hash keyed with a secret that is replaced each UTC day.

Seats are `s0`, `s1`, … in join order (bots take their listed indices). A turn clock that runs out logs
`{type: 'turn-timeout'}` and the bot moves for that seat.

Playtest analytics (R-6, ADR 0003):

- `startStack({analyticsStaleMs?})`: an unfinished table on a live version with no move for this long counts as abandoned (default 7 days).
- `POST /api/v1/tables/:id/feedback {token, rating 1-5, comment? (at most 1,000 chars)}` returns `201 {seat, rating}`. Errors: 403 for a bad seat token, 400 for a bad rating or comment, 409 while the match is unfinished, and 409 for a second rating from the same seat.
- `GET /api/v1/games/:gameId/analytics` with `Authorization: Bearer <linkToken>` (404 otherwise) returns, newest version first:
  `{gameId, name, versions: [{versionId, semver, created, revoked, matches: {total, completed, abandoned, inProgress, revoked}, abandonmentRate, matchLength: {avgMoves, medianMoves, avgDurationSeconds, medianDurationSeconds}, winRateBySeat: [{seat, matches, wins, ties, winRate}], byOption: [{id, label, values: [{value, text, default, matches, medianMoves, winRateBySeat}]}], feedback: {count, avgRating, entries: [{seat, rating, comment, submitted}]}}]}`
  `ties` counts every shared win: a tie, a team's win and a whole table's. Each winner's share of the rate is 1 divided by the winners.
- `GET /api/v1/links/:token` also returns `gameId`.
- Dashboard page `/g/:linkToken/dashboard`. Selectors:
  - `analytics-dashboard`, and `version-analytics` (with `data-version-id`, `data-semver`)
  - `metric-matches` (with `data-total`, `data-completed`, `data-abandoned`, `data-in-progress`)
  - `metric-abandonment` (with `data-rate`)
  - `metric-length` (with `data-avg-moves`, `data-median-moves`, `data-avg-seconds`, `data-median-seconds`)
  - `seat-win-rate`, `feedback-summary`, `feedback-entry`
- When the match is over, the table page shows `feedback-form`, `feedback-rating`, `feedback-comment` and `feedback-submit`, then `feedback-sent`. The
  rating starts unset, and `feedback-submit` is disabled until one is chosen.

## Shell (under `shellUrl`) and game frame (under `sandboxUrl`)

| Selector | Meaning |
| -------- | ------- |
| `/g/:linkToken/learn` | opens the game's lesson on this device, where it was left, at `/t/local-learn-<gameId>`: `[data-testid=lesson]` (`data-step`) beside the board, with `lesson-text`, `lesson-next` on a step to read, `lesson-show` on one to play, `lesson-skip`, and `lesson-play` and `lesson-again` at the end. The board rings what the step names with `[data-point=<item id>]`, and its buttons carry `data-item` |
| `/t/:tableId` | one table page from invite to match. A guest gets `[data-testid=arrival]` ("Hex with Priya", the open seats, `input[name=nickname]`, `[data-testid=join]`) beside the game, which loads while they read. A seated player gets `[data-testid=waiting-lobby]` until the match starts: `[data-testid=invite-share]` where the device has a share sheet, `[data-testid=invite-copy]`, `img[data-testid=invite-qr]` (QR of the join URL) |
| `[data-testid=seated]` | shown once seated |
| `[data-testid=seat-view]` | `data-seq` (frame seq), `data-your-turn` (`true`/`false`) |
| `iframe[data-testid=game-frame]` | the game UI, from `sandboxUrl`, `sandbox="allow-scripts"`, `connect-src 'none'` |
| `[data-move-index]` (in the frame) | a highlighted legal move; `[data-cell]` marks every board cell |
| `[data-testid=confirm-move]`, `[data-testid=undo]` | turn confirm and undo |
| `[data-testid=message]` | plain-text explanation of a refused or illegal action |
| `[data-testid=seat]` | one per seat, `data-bot` `true`/`false`, bot seats show the word "Bot" |
| `/queue`, `[data-testid=queue-item]` | the Your-turn queue: `data-table-id`, `data-your-turn` |
| `[data-testid=person-<seat>]`, `[data-testid=chat-person]` | another player's name, in the seat list and on a message: opens `[data-testid=person-actions]` with `mute-player`, `block-player` and, on a message, `report-message` |
| `[data-testid=chat-to-table]`, `[data-testid=chat-to-team]` | who the next message goes to, while the game has team chat; `chat-message-team` marks one that only a team was sent, and `team-<seat>` is a seat's side in the seat list |
| `[data-testid=chat-settings-toggle]` | the host's chat switches: `chat-reactions-only`, and `chat-filter` at a private table |
| `[data-testid=rematch]` | one-click rematch on a finished table |
| `[data-testid=summary-swap]` | on the end screen: a rematch with everyone moved round one seat |
| `[data-testid=summary-seats]` | in its place once a rematch is open: whether seats were swapped |
| `[data-testid=standing-wins-<seat>]` | on the end screen, from the second game in a row: that player's wins |
| `[data-scroll-x]` | a container meant to scroll sideways (a hand tray); its children are not "clipped" |
| `window.__bgcToken` | the page's seat token, for checks that also connect over the wire (only attached when built with `--test-hooks` / `BGC_TEST_HOOKS=1`) |

### A table on this device

With `<Shell localPlay />`, or `?local` on the Reference host, a table for one player and bots with no turn timer runs in the browser (`apps/web/src/local`). Its id starts with `local-`, `/t/<id>` opens it like any other, and it answers the table API and socket messages above for everything one player can do. It takes no second player and never moves to a host.

- `@boardgamecommons/shell/local` exports `startLocalTable({linkToken, seats, bots?, nickname, botDifficulty?, options?})`, `deleteLocalTable(id)`, `isLocalTable(id)`, `keepGame(linkToken)`, `isGameKept(linkToken)`, `warmGame(linkToken)`, `openLesson({linkToken, nickname?, again?})` (the game's lesson, where this device left it unless `again`; its table's id starts with `local-learn-`, `isLesson(id)`, and My Table leaves it out), `hasLesson(linkToken)` and `localApi(method, path)`, which answers `/tables/local-…` as `/api/v1` would. If a start fails while online, start a host's table instead, as the shell does.
- `GET <sandboxUrl>/bundle/<versionId>/local.json` gives `{rules, page: {path, html}, files}`. Each path in `files` is then fetched beside it. So whoever has a version's id can download its rules.
- The rules run in a worker, and the game's page in an iframe, each inside a `sandbox="allow-scripts"` frame with no origin and no network. The kernel, the seed and the log stay in the shell.
- The frames' scripts carry the shell page's CSP nonce, so a host page that mounts `<Shell localPlay />` needs a nonce on its own scripts, the frame origin in `connect-src` and `blob:` in `worker-src` (`packages/runtime/src/security.ts`).
- Games, their files and tables are in IndexedDB (`bgc:local`). The site that mounts the shell keeps its own pages for offline use.

Settings (T-8): the shell keeps `{text: 100|150|200, motion: '1x'|'2x'|'off', contrast?: 'auto'|'more'|'standard', muted?: boolean, ambient?: boolean, volume?: number, shareTouch?: boolean, shakes?: boolean}` in this browser's localStorage (`bgc:settings`; a player is a browser profile, Phase 1 has no accounts) and applies it to its own root. On connect, the shell sends `{t: 'bgc-init', versions?}` with a `MessagePort` and the frame answers `{t: 'ready', v?}` with the highest agreed Host protocol version. Over the frame port the shell sends `{t: 'settings', settings}` when the frame says `ready` and on every change; `connectToShell` applies it in the frame (`applySettings` in `@boardgamecommons/core`) and never passes it to the game's `onFrame`. The frame answers each frame it draws with `{t: 'shown', seq}`, and reports its content height with `{t: 'size', height, viewport}`, where `viewport` is its own `innerHeight` at the same moment: the shell switches to the flow layout only when `height > viewport`. The shell also sends `{t: 'platform', platform}` (`ios`, `macos`, `windows`, `android` or `other`, set on the frame's root as `data-platform` for chrome materials only), `{t: 'panel-open', open}` (`data-shell-panel-open` on the frame's root, so a game's shortcuts stay inert behind a shell panel), and `{t: 'tool', id}` when a player activates a game tool promoted into the shell's top row. In a lesson it sends `{t: 'point', ids, focus?}`: what the step is about, by the ids of the game's items (`onPoint` on the bridge), and with `focus` the keyboard goes to the first of them that can be pressed. At a table on a host it sends `{t: 'hands', hidden, share}`, now and on each change: the seats this player has muted or blocked, and whether this player's hand may be sent (never from a spectator, a replay, a shared device or with `shareTouch` off). Then `{t: 'reaction', seat, reaction}` for each quick reaction this player sees, which the figure at that seat acts out, and `{t: 'hand', seat, hand}` for each thing another player's hand does, and the frame sends this player's as `{t: 'hand', hand}`: a touch, knock, wave or shake. Raised hands and nudges come only from the shell's buttons. The frame says `{t: 'holding', on}` when a piece is picked up or let go, and the shell then takes the phone's movement for no shake until a second after. A frame that has had no `hands` shows none, and a game without `GameUi.touch` neither shows nor sends any. A frame's `{t: 'propose', move, about?}` may carry a sentence on what the thing tried does, which the shell says beside the rules' reason. The frame may send `{t: 'hud', hud}` where `hud` carries optional `{status, badge, actions, confirmLabel, tools, seatNames}`: the shell shows `status`/`badge` in its one chrome row in place of its own turn text (where the turn buttons are under the table, the row says whose turn it is and the bar below says the rest of `status`, in the place of a Confirm with nothing to confirm), uses `confirmLabel` for its confirm button, renders `tools` (`{id, label, shortLabel?, icon?, badge?, emphasis?}`) in the top row (or an overflow menu where that row is short of room; a tool with the id `display` and no other beside it is then in Settings), and uses `seatNames` in the table drawer and move log. The optional `hud.actions` value `'header'` places turn actions in that row at every width; `'header-with-frame-confirm'` also leaves confirmation to the frame’s own control. A frame message is `{t: 'frame', frame, pending, lapsed?}`: `pending` is the chosen move waiting for confirm, and `lapsed` one chosen on an earlier frame that is still legal. A game that knows the question has not changed (`GameUi.decision`) answers `{t: 'keep', seq}`, and the shell makes it pending again unless the player has cancelled, replaced or confirmed since. When bots move, the room settles and saves all their moves, then sends one `{t: 'frame', frame, logFromSeq}` for each, with no legal moves, undo or clock in any but the last, and the shell shows them one at a time: half a second each, two seconds at most, and nothing with motion off. A frame that says `{t: 'ready', catchUp: true}` sends `{t: 'catch-up'}` when the player presses the table or a key, and the shell then shows the newest frame at once; a frame that does not say so (an older Kit) never waits. The frame can also send `{t: 'cancel'}`, `{t: 'confirm'}`, `{t: 'undo'}` (which the shell checks exactly as it does its own buttons), `{t: 'tool-closed', id}`, `{t: 'contrast', contrast: 'more'|'standard'}`, and `{t: 'audio', audio: {muted?, ambient?, volume?}}`.
