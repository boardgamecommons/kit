# Board Game Commons

An open digital board game ecosystem that takes an independent designer's prototype to a
rules-enforced, playable playtest in the browser.
_Avoid_: Boardfolk (the name until 2026-11-28)

## Products

**Platform**:
The hosted Board Game Commons service where people play **Games**: play client, hosted runtime, accounts and, later,
the public site.
_Avoid_: Board Game Commons website, the site, BGA alternative

**Kit**:
The open toolset a **Designer** builds a **Game** with: rules core, CLI, simulator, bots, checks and a
**Reference host** for local play.
_Avoid_: SDK (as a product name), Developer Toolkit, framework

**Studio**:
The AI-native builder that helps a **Designer**'s own coding agent turn a rulebook into a **Game**.
_Avoid_: Board Game Commons AI, agent hierarchy

**Workshop**:
Publishing and discovery of **Games** on the **Platform**, from unlisted links to a catalogue.
_Avoid_: marketplace (until it sells), store

**Groups**:
Private communities that play together on the **Platform**, starting with **Playtest groups**.
_Avoid_: clubs (as the product name), workplaces

## People

**Designer**:
An independent board game designer who can code a little and builds a **Game** with the **Kit**,
usually through a coding agent.
_Avoid_: developer, creator (when the launch audience is meant)

**Playtest group**:
The people a **Designer** invites to play and give feedback on a **Game**.
_Avoid_: testers, players (when the group is meant)

**Guest**:
A person who plays without an **Account**. A guest is a full player: they start, join and finish **Games** like anyone else.
_Avoid_: anonymous user, visitor, unregistered player

**Account**:
A person's optional, lasting identity on the **Platform**, opened with a passkey. The **Kit** has none.
_Avoid_: profile, user, login, membership

**Player id**:
The random id by which a host knows that several seats belong to one person. It names nobody and opens nothing by itself.
_Avoid_: account id, user id, tester id (which counts browsers)

**Recovery code**:
A one-time code that opens an **Account** when its passkey is lost. The six-character code that moves one guest seat to
another browser is a **seat recovery code**.
_Avoid_: backup password, reset code

**Seat token**:
The secret that lets one browser play one seat at one table.
_Avoid_: session, login token, player token

**Linked seat**:
A seat that belongs to a **Player id**, so each of that person's browsers can hold a **Seat token** of its own for it.
_Avoid_: claimed seat, owned seat, registered seat

**Figure**:
The character that stands at a seat for the person or bot who plays there. A seat gets one by its place at the table until its
player chooses another.
_Avoid_: avatar, mascot, profile picture

## Games

**Game**:
A board game built with the **Kit** and published to the **Platform** as immutable versions.
_Avoid_: app, project

**Option**:
Something a table may change about a **Game** when it is set up, such as Hex's board size. The Designer declares each one with a
default. A table that changes nothing plays the game as it comes, and one that changes something says so.
_Avoid_: variant, setting (settings belong to the player), house rule.

**Team**:
Seats that win or lose as one in a **Game**. The game names them, and says whether partners may write to each other alone.
_Avoid_: side, party, alliance

**Shared win**:
A **Game** the whole table wins or loses, against the game itself.
_Avoid_: co-op victory, group win

**Tutorial**:
What teaches a **Game** by playing it: a fixed seed, scripted moves for the other seats, and steps that each say one thing.
Data beside the game, in `tutorial.json`.
_Avoid_: walkthrough, onboarding, tour

**Lesson**:
A **Tutorial** being played on a player's own device. It keeps its place, and players open it with `Learn`.
_Avoid_: practice game, demo

**Reference game**:
A first-party **Game** that shows the **Kit** in use; original **Games** come from **Designers**.
_Avoid_: sample, demo

## Hosting

**Reference host**:
The **Kit**'s local copy of the runtime, where a **Designer** plays and checks a **Game** before pushing it.
It shares its API handlers, match rooms and catalogue with the **hosted host**.
_Avoid_: dev-host, local platform

**Hosted host**:
The **Kit** package `host`: the runtime as Cloudflare Workers, which the **Platform** deploys. It holds the catalogue,
the match rooms and the published bundles, and serves game frames from a hostname of its own.
_Avoid_: hosted runtime, platform backend

## Building

**Upstream skill**:
An agent skill owned by one of a **Game**'s dependencies, such as PixiJS's, which the **Kit** points the
**Designer**'s agent at rather than copying.
_Avoid_: vendored skill, third-party skill

**Semantic presentation model**:
The one description of what a **Game** shows (objects, positions, labels, selection and legal
interactions) that every renderer and the accessibility mirror read.
_Avoid_: scene graph, view model

**Compatibility renderer**:
The 2D canvas way of drawing a **Game** for devices without usable GPU graphics, read from the same
**Semantic presentation model**.
_Avoid_: fallback game, lite mode
