# Board Game Commons Kit

The open toolset a Designer builds a board game with: the rules core, tabletop primitives, the `bgc` CLI,
agent skills, a sandbox, and the Reference host for local play. Names are in `GLOSSARY.md`.

## Layout

| Path | What it holds |
| ---- | ------------- |
| `packages/core` | Rules kernel: the `Game` contract, seeded RNG, projection, replay, bots (MCTS), manifest checks; `./room` is what every room shares, on a host or on a device |
| `packages/tabletop` | Components: decks, hands, grids, counters, CSV import |
| `packages/sandbox` | QuickJS-Wasm worker pool that runs a game's rules with no I/O |
| `packages/presentation` | The shared table UI every game frame imports: `mount`, the mirror, the PixiJS stage, Adaptive Quality, sound; `src/recorded/`, `src/woods/`, `src/men/` and `src/faces/` hold recorded sounds, real woods, chessmen, Mahjong faces, and Shogi and Chinese Chess characters a game may ask for, each with a row in `CREDITS.md`; `src/hands/` shows other players' hands and decides what a finger may share |
| `packages/runtime` | The Reference host: Miniflare Durable Objects, the HTTP API, the built shell |
| `packages/host` | The hosted host: `@boardgamecommons/host` (the same API handlers, `MatchRoom` and catalogue as Cloudflare Workers: an API Worker with a Catalog Durable Object, and a frame Worker). Rules run inside the API Worker on a QuickJS that counts its own CPU use (`src/rules.ts`); `node scripts/meter-quickjs.ts` rebuilds that engine after a QuickJS update. Published as source to npm; the Platform deploys it |
| `packages/cli` | `bgc`: init, rules lock and check, tutorial check, sim, bots, fuzz, replay, dev, push, host export and import; the agent skills and templates |
| `packages/games/` | Reference games: Hearts, Spades, Euchre, 500 (`five-hundred`), Cribbage, Oh Hell, Bridge, Gin rummy, Hex, Terraces, Go, Reversi, Chess, Chinese Chess (`xiangqi`), Shogi, Draughts, Backgammon, Loaded Words, Millrace, Crokinole, Dominoes (not published). Hearts, Spades, Euchre, 500, Oh Hell and Bridge share `tricks` in `tabletop`, and all eight card games `presentation/src/card-table.ts`; `node scripts/cribbage-hands.ts` counts every Cribbage hand two ways (about 3 minutes). `node scripts/bridge-contracts.ts` measures the contracts Bridge's bots bid, and `--show 5` prints the worst. Go and Reversi share `presentation/src/square-board.ts`; Millrace is a co-operative game of ours, with its own `BRIEF.md`; `node scripts/millrace-odds.ts` measures how often bots win each valley and level. `node scripts/go-strength.ts` measures the Go bot against GNU Go. `node scripts/shogi-strength.ts` measures the Shogi bots against Fairy-Stockfish; they think with `ponder` in `tabletop`, which plays on one board and takes moves back. Crokinole's `src/physics.ts` slides discs in whole numbers, so a flick ends in the same place in every engine. `node scripts/backgammon-train.ts` teaches the Backgammon bots and writes `backgammon/src/weights.ts`. Loaded Words is a team word game of ours: `BRIEF.md` in its folder says why it plays as it does, and `node scripts/word-meanings.ts <vectors.txt>` rebuilds its bots' numbers after a change to its words |
| `apps/web` | `@boardgamecommons/shell`: the table shell as a `<Shell apiBase>` component (ticket 62), and the standalone page the Reference host serves. `src/local/` runs a table on the player's own device (`docs/mvp-interfaces.md`). `src/voice/` changes a player's recording to their Figure's voice on their device; a site serves its worker and 66 MB of files under `/voice/` (`node apps/web/voice-files.mjs <folder>`), and nothing fetches them until the player asks. The talk button and notes at the table are `voice-kit.js`, loaded only where the host's chat settings say `voice` (`src/voice/wire.ts` is what the shell and that host say to each other) |
| `checks/`, `scripts/mvp-check` | One acceptance check per requirement row; `K-1` proves the packed Kit works installed |
| `scripts/load` | `npm run load`: 200 Hearts tables of four on a host of its own, for lost moves, leaks and errors (its own CI job, about a minute). `npm run spike:hostile` (S-1) and `npm run spike:async` (S-2) run here, or against any host with `-- --host <address>` |
| `docs/mvp-interfaces.md` | The surfaces the checks use |
| `docs/runbook.md` | Backing up and restoring a host, and what to do in the five likeliest failures |

## Rules

- `npm run check` must pass: `scripts/check-names.ts`, `scripts/check-boundaries.ts`, `scripts/check-api-surface.ts`,
  `scripts/check-docs.ts`, `scripts/check-credits.ts`, `scripts/check-size-perf-baseline.ts`, every package and reference game's own tests (`scripts/test.ts`),
  then `scripts/mvp-check`.
- Import another Kit package by name, through its `exports`, never by relative path.
- `scripts/pack-kit.ts` builds the npm tarballs. The published Kit packages share one version. A local pack is
  stamped `<version>-local.<commit>`; only `publish.yml` passes `--version`, and pack-kit refuses a version already
  on npm. Every merge to `main` publishes `<next minor>-next.<run>` to the `next` dist-tag; a `v*` tag publishes
  `latest` (ticket 61).
- The project was called Boardfolk until 2026-11-28. Only `GLOSSARY.md` and `scripts/check-names.ts` keep
  the old name; the check fails on it anywhere else.
- Load runs only on this machine: `npm run load` takes no address, and refuses a machine that is busy or has under 4 GB of
  free disk. Label its times as local; they don't predict Cloudflare's.
- Game UIs (every template and every Reference game) use ADR 0005's stack: React 19, Base UI, Motion,
  `@dnd-kit`, Howler.js and PixiJS v8, with one semantic presentation model read by the PixiJS stage, the
  Compatibility renderer and the accessibility mirror. Never a plain HTML/CSS game UI. Shared UI code lives in
  `packages/presentation`, which the templates and the Reference games import (ticket 60); never copy it back into a
  game.
- For production game art and interaction checks, follow [the production guide](packages/cli/skills/bgc-presentation/production-art.md)
  from `bgc-art-direction` through `bgc-presentation` and `bgc-visual-refine`.
- Tables follow `packages/cli/skills/bgc-presentation/table-design-rules.md`: game actions are played on in-world objects,
  only chrome uses buttons, text lives in DOM, one chrome row at compact width. It ships with the skills, so Designers get it too.
  The shell's visual system is `DESIGN.md`.
- Australian English.
