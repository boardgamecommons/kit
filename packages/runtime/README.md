# @boardgamecommons/runtime

The local-only match runtime (ADR 0001 (a), (b), (e), (f)). `startStack({dataDir, budget?})` starts it all in
one Node process and returns `{apiUrl, shellUrl, sandboxUrl, dataDir, sweep(), restart(), stop()}`. The HTTP API and
WebSocket protocol are in `docs/mvp-interfaces.md`.

| Part | File | What it does |
| ---- | ---- | ------------ |
| Control plane | `src/stack.ts`, `src/api.ts` | `http://localhost:<port>`: `/api/v1/*`, the shell from `apps/web/dist` (SPA routes `/`, `/t/*`, `/g/<link>`, `/queue`), and the room WebSocket, proxied to Miniflare once the seat token checks out |
| Catalog | `src/catalog.ts` | `node:sqlite` at `<dataDir>/catalog.sqlite`: versions, one private link per game, tables, seats, revocations |
| Rooms | `src/worker/index.ts` | Runs in workerd, bundled by esbuild. One SQLite-backed `MatchRoom` Durable Object per table, persisted under `<dataDir>/do` |
| Rules sandbox | `env.SANDBOX` in `src/stack.ts` | A Node function that loads a version's `rules.js` from R2 (`<dataDir>/r2`) and runs it in `@boardgamecommons/sandbox` |
| Game for a browser to run | `src/local.ts` | `/bundle/<versionId>/local.json` on the frame origin: the rules, the page and the list of files, for a table on the player's own device |
| Game frame origin | `serveFrame` in `src/stack.ts` | `http://127.0.0.1:<port>/bundle/<versionId>/{ui,assets}/*` from R2, under a CSP with `connect-src 'none'` and `frame-ancestors <shell>`, and `access-control-allow-origin: *` so the opaque-origin frame can upload its own images to WebGL |
| Health and the log | `src/health.ts`, `src/log.ts` | `GET /api/v1/health`, and the JSON lines both hosts write: fixed fields only, one request id from the API into the room, never an error's message. `docs/runbook.md` lists every line |
| "Play with people" | `src/quick-match.ts` | The clocks of a public table, where strangers wait for each other, and which tables count as waiting. The seat is chosen in `api.ts` |
| Deleting old data | `src/retention.ts` | How long each kind of player data is kept, and the hourly sweep that deletes it in small batches. A table's room goes first and its catalogue rows last, so a sweep that stops halfway does that table again. `docs/runbook.md` lists the periods |
| Backups | `src/backup.ts`, `src/worker/restore.ts` | `exportHost` and `importHost`: a stopped host's catalogue, bundles and rooms to one private file and back. Tables are read by name, so a new one needs no change here; `docs/runbook.md` says how to use them |

## A move

1. The shell checks the seat token at the WebSocket upgrade, then forwards the socket to the room with the
   seat in a header. The room keeps the seat in the socket's hibernation attachment.
2. The room queues the message behind any other work (one job at a time) and calls the kernel's `act`. Its
   `GameHost` sends each rules call to `env.SANDBOX`. A move gets 25 ms of CPU, and setup and bot moves get 1 s.
   A sandbox error comes back as `{t: 'error'}`, and the room carries on.
3. Bots move (`playBots`). The room writes the `MatchRecord` and appends audit rows in one synchronous
   block, then resets the turn-clock alarm and sends each socket its own `frameFor` frame.

## Rules the code keeps

- No timers in `src/worker/`: the turn clock is a storage alarm (`checks/R-1` greps for timers).
- One process at a time holds a data folder (`host.lock`), so a backup never reads a folder that is being written.
- An idle room writes nothing. Restarting evicts every room, and each one wakes from its own SQLite.
- A semver is published once. Re-pushing it gets a 409, even with the same bytes.
- Revoking a version sends `{t: 'revoked'}` to every live table on it and closes their sockets. After that,
  joins, connects and new tables on that version get 410.
- The budget guard (`maxRooms`, `maxBundleBytes`) answers 429 or 413 and fails closed.
- The worker trusts only requests that carry the per-boot `INTERNAL_KEY`, so the Miniflare port cannot be
  used to skip the token check.

`node --test packages/runtime/test/` runs the package test.
