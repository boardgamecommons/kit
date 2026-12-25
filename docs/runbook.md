# Host runbook

What to do when a host is unwell, and how to back one up. It covers both hosts in `GLOSSARY.md`: the Reference host, which
runs on one computer, and the hosted host on Cloudflare.

Never paste a seat token, a game link token, a seed or a line of a backup into a chat, an issue or a log. Name a table by its id.

## Is it well?

`GET /api/v1/health` answers 200 and `{"ok": true, …}` when a table could be played right now, and 503 when it couldn't. It
needs no token, so any uptime service can ask it every minute. An answer stands for 10 seconds, so asking more often costs nothing.

| Part | What was tried | When it is false |
| ---- | -------------- | ---------------- |
| `catalogue` | A read | No table can be made, joined or found. See [failure 3](#3-every-game-breaks-at-once) |
| `room` | A room kept for this saved a row | Tables can't save a move. On a Reference host, look for a full disk first |
| `rules` | The sandbox ran one line of rules. Null when the room didn't answer | Every game is stuck, whoever made it |

It doesn't read a game's files, so one broken game or a store that has lost its files doesn't show here. See failure 2 for those.

`GET /api/v1/status` (hosted host, admin only) has `counters`: for each UTC day of the last 30, how often each of these happened. A day or
a name that isn't there means none.

| Counter | Counts | Worry when |
| ------- | ------ | ---------- |
| `failedMoves` | Moves the rules, the room or the host could not finish | It is more than a handful. Look for `move-failed` |
| `refusedMoves` | Moves the rules said no to, such as one sent just after the turn passed | It jumps after a new version of a game |
| `slowMoves` | Moves that took over 2 seconds, with the wait for earlier moves and the bots' answers | It grows from one day to the next. Look for `slow-move` |
| `reconnects` | A seat's socket opened again: a reload, a new device or a lost connection | It jumps with no more players than usual |
| `unwrittenNotes` | Voice notes that could not be written out, and so were not sent | It jumps. Look for `voice-not-written` in the log |
| `refusedJoins` | A full table, a wrong seat link, a visitor over a limit | It jumps. Look at the `status` of the `join` requests |

A room sends its counts at most every 10 seconds and can lose a few when it goes to sleep, so read them as "about". The log has every one.

## Read the log

Each line is one JSON object with a `time`, a `level` and an `event`. On the hosted host, search it in Cloudflare under the Worker's
Observability tab, which keeps lines for 7 days on the paid plan (checked December 2026). A Reference host writes to its terminal,
and only warnings and errors unless it is started with `startStack({ dataDir, logLevel: 'info' })`.

**Follow one request.** Every answer has an `x-bgc-request` header, and each line about that request has the same id in `request`, in
the API and in the table's room. A socket keeps the id of the request that opened it, so all of that player's moves carry it.
**Follow one table** with `table`.

| `event` | Level | Means |
| ------- | ----- | ----- |
| `request`, `socket-opened`, `move` | info | Something was asked and answered. `ms` is how long it took |
| `move-refused`, `socket-refused` | info | The rules, or the seat check, said no |
| `slow-move` | warn | Over 2 seconds. `botMoves` says how many bot moves were part of it |
| `rules-failed` | warn | A game's rules broke. `reason` is `cpu`, `memory` or `stack` for a limit, `turn` for too long in one turn, `missing` for lost files, `error` for a fault of the game's own, `host` for one of ours. `version` names the game |
| `move-failed` | warn | A player's move was lost with it, and they were told. `reason` is `rules`, `host`, or `busy` when too much was waiting |
| `bots-stalled`, `turn-clock-failed` | warn | The table waits: a bot could not move, or a turn that ran out could not be played. Bots try again when a player loads the table |
| `frames-not-sent` | warn | A change was saved but not everyone saw it. A reload shows it |
| `report-failed` | warn | The room could not tell the catalogue something. A move's report is sent again |
| `chat-not-checked` | warn | The chat checker failed (`reason`), so a message went out on the word filter's answer. Many in a row: the service is down, or `CHAT_CHECK_KEY` is wrong (`status` 401) |
| `voice-not-written` | warn | A voice note could not be written out (`reason`), so it wasn't sent, and its sender was told. Many in a row: the service behind `TRANSCRIBE` is down. Take the binding away to take the talk button off every table |
| `push-failed`, `rematch-not-announced`, `sweep-left-table` | warn | That one thing was missed. Play goes on |
| `browser-not-closed`, `player-not-forgotten` | warn | A signed-out browser is still connected to a table, or a deleted player still has a name at one. Their tokens are ended already. The platform is told that it is not finished, and asks again |
| `request-failed` | error | An answer of 500 or more. The line with the same `request` before it says why |
| `internal-error` | error | A fault in the host itself. `at` is the place in the code |
| `catalogue-unreachable`, `room-unreachable`, `rules-unavailable` | error | Part of the host did not answer. See failure 3 |
| `admission-failed` | error | A publish could not be checked. Nothing was published |
| `sweep-failed` | error | Old data was not deleted this hour. The next sweep tries again |
| `unwell` | error | The health check failed. `op` names the part |

A line never holds an error's message, because a game's rules can write a player's hand into one. It has the kind of error and where it
happened. `packages/host/test/logs.test.ts` plays a game that does exactly that and searches the log for every token, seed, card, name
and chat message. To log something new, add it to `packages/runtime/src/log.ts`; never call `console` in a host. Never let an exception leave a
Worker or a Durable Object either: Cloudflare logs it with its message.

**Keep Cloudflare's own invocation logs off** (`observability.logs.invocation_logs: false` in each Worker's settings). They record the address
of every request, and a socket's address holds its seat token. Cloudflare hides values it recognises, and says that it can miss some.

## Back up and restore a Reference host

Everything a Reference host knows is in its data folder, the `dataDir` given to `startStack`. `bgc dev` uses a temporary
folder and deletes it when it stops, so there is nothing to back up there.

1. Stop the host. The export refuses a folder in use, but a host from a Kit without these commands doesn't mark its folder,
   so make sure yourself that an older one has stopped.
2. `bgc host export <data folder> <backup file>`
3. Start the host again.
4. Copy the file somewhere private, on another machine.

To restore:

1. `bgc host import <backup file> <new data folder>`. The folder must be empty or not exist yet, and becomes
   private to the account that runs the import.
2. Start the host on the new folder: `startStack({ dataDir: '<new data folder>' })`.
3. Open one table with a seat link from before, and make sure it shows the hand it did then.

**The backup opens every seat.** It holds seat tokens, link tokens, seeds, every hidden card, chat and the addresses on the
waitlist. The file is readable only by the account that made it, on systems with file permissions, and it is not encrypted.
Keep copies where only the people who run the host can read them, and delete old ones.

What to expect:

- Seat links and game links carry the same tokens, so they work once the host answers at its old address. The Reference host
  picks a free port each time it starts, so send players the new address with the old path.
- Turn clocks stop at the export and run on from the import, so nobody is timed out for the time in between. Import just
  before you start the host.
- Moves made after the export are lost. Tell the players which move their table went back to.
- The counts behind the visitor limits are left out, and start again from zero.
- A backup goes into the Kit version that made it or a later one. An import with an older Kit is refused when the backup has
  tables or columns that Kit doesn't know. A failed import leaves no games in the folder.
- An import that was cut off, by a power cut or Ctrl-C, leaves a folder no host will start on. Delete it and import again.

**Try it before you need it.** Import the newest backup into a spare folder and open a table. A backup nobody has restored is a guess.

## What a host keeps, and for how long

A host deletes player data by itself: a sweep runs within a minute of the host starting and every hour after that. On the hosted
host it is the catalogue's alarm.

| Kind | Name in `keepDays` | Kept for |
| ---- | ------------------ | -------- |
| Chat | `chat` | 30 days after the game ends |
| Chat a player took back | `removedChat` | 7 days, and never past the chat's own period. Nobody sees it, but it can still be reported |
| Recordings of voice notes | `recordings` | 1 day after the game ends. The words are chat and stay as long as chat does. A refused recording is never kept, only its SHA-256 hash and the answer it got, for as long as this |
| Recordings at a game still in play | `recordingsInPlay` | 30 days after they were sent |
| Nicknames and browser ids at a table | `names` | 30 days after the game ends. The seats are called Seat 1, Seat 2 and so on afterwards |
| A whole unfinished table: seats, chat, recordings, moves and issue reports | `unfinishedTables` | 180 days after its last move or its last new player. At least 31 |
| Push subscriptions | none | Until the game ends, or the push service says the address is gone |
| A signed-in player's id on a seat, the hash of each browser's seat token, and which browser id each of their browsers uses | none | Until the platform says the browser signed out or the player was deleted, or the player takes the seat out of their account. The ids are random and name nobody here |
| Ids of browsers, players and passkeys that were ended | `endedIds` | 35 days, and at least that, so that a backup can't bring them back |
| Seat recovery links and codes | `recoveryCodes` | 1 day after use or expiry |
| The words of a rating | `comments` | 365 days. The stars stay |
| Issue reports | `issueReports` | 365 days |
| Reported messages, with the chat before them, and the recording of a reported voice note | `messageReports` | 90 days |
| Blocks, with the nickname the player was blocked under | `blocks` | 730 days |
| Waitlist addresses | `waitlist` | 365 days |
| Counts behind the visitor limits | none | Until their window closes, at most a day |

What stays for good is what the results and replays need: a finished game's moves, seed, seats, winners, scores and stars, and how
many unfinished tables each version lost.

- Change a period on the hosted host with `POST /api/v1/limits` and `{"keepDays": {"chat": 7}}`, on the Reference host with
  `startStack({ dataDir, keepDays: { chat: 7 } })`. A shorter period takes effect at the next sweep and can't be undone.
- `GET /api/v1/status` shows the periods and what the last sweep removed. `failed` counts tables whose room did not answer; the
  next sweep tries them again. An unfinished table is also kept, and counted here, while its rules fail, because nobody can say
  whether its game is over. If it stays above 0, look for `sweep-left-table` in the log.
- `POST /api/v1/tables/:id/forget` takes one player's name, chat and alerts off one table at once, and deletes the
  recordings of their voice notes. The words can still be reported for 7 days, as chat can. A report made before that keeps its recording
  for the report's own 90 days.
- `GET /api/v1/message-reports/:id/recording`, with the admin secret, plays the recording of a reported voice note. It is a player's own voice: don't save it anywhere else.
- **Copies outlive the original.** A backup still holds what was deleted after it was made, and Cloudflare can restore a Durable
  Object to any point in the last 30 days. After a restore the next sweep deletes again what is past its period, but not what a
  player asked to have removed.
- **Restoring one table's room without the catalogue** can bring back chat and names the catalogue has marked as cleared, and
  the sweep won't look at them again. Restore the catalogue to the same moment, or set that table's `chat_cleared` and
  `names_cleared` back to null.
- A Reference host that has been off for half a year deletes its unfinished tables a minute after it starts. To keep them, start
  it from code with `startStack({ dataDir, keepDays: { unfinishedTables: 3650 } })`; no `bgc` command sets this.

## Which copy to use on the hosted host

`bgc host export` reads a Reference host's folder. The hosted host has no export yet. Its safety net is Cloudflare's
[point-in-time recovery](https://developers.cloudflare.com/durable-objects/api/sqlite-storage-api/) (checked December 2026):

- Each Durable Object with SQLite storage, which here means each table and the catalogue, can go back to any point in the last 30 days.
- It runs from the object's own code: `getBookmarkForTime`, then `onNextSessionRestoreBookmark`, then `ctx.abort()`. **This
  host has no route that calls them yet**, so using it today means deploying one.
- It restores an object in place. It does not make a copy, and it does not work in local development.
- `onNextSessionRestoreBookmark` returns a bookmark from just before the restore. Write it down: it undoes the restore.

| What happened | Use |
| ------------- | --- |
| One table was damaged by a bug in the last 30 days | Point-in-time recovery of that table |
| The catalogue was damaged in the last 30 days | Point-in-time recovery of the catalogue. Tables made and seats taken since then stop opening, so choose the latest good moment |
| A Durable Object class or the account is gone, or the damage is older than 30 days | A backup file. Point-in-time recovery can't help, because its history belongs to the object |
| A published game's files are gone from R2 | A copy of the bucket. Point-in-time recovery doesn't cover R2, and a version can't be published twice |
| A Reference host | A backup file. There is no point-in-time recovery off Cloudflare |

## After a restore, on a host with player accounts

A platform with accounts keeps the account, and the host keeps the seats. A restore takes one of them back in time and not the other, so a
browser that was signed out could get in again. Keep the site closed until this is done. The calls are in *Players* in
`docs/mvp-interfaces.md`, and the platform's own runbook has the script that makes them.

| Restored | Do |
| -------- | -- |
| The catalogue, or a table | Have the platform send every ending from the last 35 days again |
| The platform's database | `endAllDevices()`. Then delete each player and passkey that `endedIds` names, and release the seats of each player in `linkedPlayers` whose account the restore lost |

## The five likeliest failures

Judged from how the host is built. None has happened in public yet, so correct this list when one does.

### 1. No new table can start

**Looks like:** starting a game answers 429. Tables already in play go on as normal.

**Do:** read the sentence in the answer.

- "…started its N tables for the month": raise `monthlyTables` with `POST /api/v1/limits`, or wait for the 1st.
- "…caps this runtime at N rooms": raise `MAX_ROOMS` on the hosted host, or `budget.maxRooms` on the Reference host. It counts
  finished tables too.
- "Too many tables were started in a short time": one browser, address or game link reached its limit. If they are real
  players, such as a school behind one address, raise `rates.tables` with `POST /api/v1/limits`.

`GET /api/v1/status` shows the limits and this month's count.

### 2. One game breaks at every table

**Looks like:** moves are refused with an error about the rules, or the log has `rules-failed`,
`bots-stalled` or `turn-clock-failed` lines with one `version`. Other games are fine, and the health check is well.

**Do:**

1. "The rules for … are missing", or `rules-failed` with the reason `missing`, means the version's files are gone from storage. Restore them from a copy.
2. Otherwise it is a fault in that version. Run `bgc fuzz` on its source to find it.
3. Publish a fixed version. New tables use it, and tables in play stay on the old one.
4. If the old version leaks hidden cards or can't be played at all, withdraw it with `POST /api/v1/versions/:versionId/revoke`.
   That ends every table on it and can't be undone, so do it last.

### 3. Every game breaks at once

**Looks like:** "The host could not load this game. Try again.", "The table could not be reached. Please try again shortly."
or a 503 at tables of different games. The health check answers 503 and names the part, and the log has `rules-unavailable`,
`room-unreachable` or `catalogue-unreachable`.

**Do:**

1. If it began with a deploy, fix the code and deploy again. Don't roll the host back: the new one may already have changed what its
   rooms save, and the old one would not understand it. A Kit from before team chat would also show what a team said to itself to everyone at the table
   and to spectators. If a host was rolled back past that, put the newer Kit back at once: what was already sent out can't be taken back. The website alone can be rolled back. To stop new tables meanwhile, set
   `monthlyTables` to 0 with `POST /api/v1/limits`, if the host still answers.
2. If not, look at [Cloudflare's status page](https://www.cloudflarestatus.com/). Moves are saved before they are shown, so
   tables come back at the last move they showed.
3. On a Reference host, look for a full disk first, then restart it. Every table wakes from its own file.

### 4. A player can't get back into their seat

**Looks like:** one person sees 403 or watches as a spectator, usually with a new phone or cleared browser. Everyone else plays on.

**Do:**

1. Ask the table's host to open the Table drawer and press Reissue seat link for that seat, then send them the link. It works once, for 15 minutes.
2. If the player still has the table open on another device, Copy seat link in its Table drawer gives them one.
3. If a bot has the seat, the player left or was timed out and replaced. The seat can't be given back.

Never look a token up in the database to send it.

### 5. Saved games are lost or wrong

**Looks like:** a table answers 404, or shows an earlier move than its players remember, or many do after a deploy or a disk fault.

**Do:**

1. Stop writing. Stop a Reference host. On the hosted host, set `monthlyTables` to 0 and deploy a fix; don't roll it back (failure 3).
2. Copy what is there before you repair it, even if it is damaged.
3. Choose the copy with the table above, and restore it.
4. Open one table of each game and compare it with what its players saw. Then tell players which move they went back to.
