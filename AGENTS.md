# Board Game Commons Kit

The open toolset a Designer builds a board game with: the rules core, tabletop primitives, the `bgc` CLI,
agent skills, a sandbox, and the Reference host for local play. Names are in `GLOSSARY.md`.

## Layout

| Path | What it holds |
| ---- | ------------- |
| `packages/core` | Rules kernel: the `Game` contract, seeded RNG, projection, replay, bots (MCTS), manifest checks |
| `packages/tabletop` | Components: decks, hands, grids, counters, CSV import |
| `packages/sandbox` | QuickJS-Wasm worker pool that runs a game's rules with no I/O |
| `packages/runtime` | The Reference host: Miniflare Durable Objects, the HTTP API, the built shell |
| `packages/cli` | `bgc`: init, rules lock and check, sim, bots, fuzz, push; the agent skills and templates |
| `packages/games/` | Reference games: Hearts, Hex, Terraces (not published) |
| `apps/web` | The reference shell the Reference host serves |
| `checks/`, `scripts/mvp-check` | One acceptance check per requirement row; `K-1` proves the packed Kit works installed |
| `docs/mvp-interfaces.md` | The surfaces the checks use |

## Rules

- `npm run check` must pass: the name check, `scripts/check-boundaries.ts`, `reuse lint` (needs `uv`), every package and reference game's own tests, then
  `scripts/mvp-check`.
- Import another Kit package by name, through its `exports`, never by relative path.
- Licences live in `REUSE.toml`: code Apache-2.0, skills and templates MIT-0, docs and images CC-BY-4.0.
  Third-party assets come in only under CC0, CC-BY (NC and ND variants included), CC-BY-SA, OFL or public domain.
- `scripts/pack-kit.ts` builds the npm tarballs. The five published packages share one version.
- The project was called Boardfolk until 2026-11-28. Only `GLOSSARY.md` and `scripts/check-names.ts` keep
  the old name; the check fails on it anywhere else.
- Australian English.
