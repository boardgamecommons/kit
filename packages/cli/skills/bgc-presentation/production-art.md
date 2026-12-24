# From art direction to a playable table

## Prove one turn before producing the set

Read the brief and `art-direction.json`. Pick the decision that is hardest to read. Sketch it at
375 × 812 and 1440 × 900 with the longest names, largest hand and busiest board. A player should be
able to point out the active seat, the object to touch, the cost, and the result of confirming.
Reserve quiet space for text and targets. Keep the main subject visible around number discs and tokens.
Record the size of the smallest on-screen piece before choosing texture resolution.

## Commission the artwork

Use supplied, cleared assets first. When the designer asks for original illustration and permits generated
art, use an available image generation tool such as ImageGen. Check the target host's art policy first.
Work locally if distribution is undecided. Keep the designer's source files intact. Don't copy a published
game's faces, logos, layouts or characters. If the project excludes generated art, give the illustrator
the same production brief. Keep each source, creator or tool, usage terms and any required attribution
beside the asset inventory. A generation disclosure does not grant a licence.

Start with one asset at play size. Ask for a consistent camera, lighting direction, palette, surface,
crop, silhouette and safe area. For example, use this brief for a terrain sheet.

> Original painted miniature landscape textures, straight down, soft morning light from upper left.
> Landscape 3:2 sheet, three equal columns by two equal rows. Top row pine forest, terraced clay,
> open pasture. Bottom row barley, slate peaks, dunes. Distinct values in greyscale. Quiet centres
> for counters. Full bleed with no gaps, perspective frame, lettering, numbers, icons or UI.

Check cell boundaries individually. Reject merged cells and illegible silhouettes. For cutouts request
transparent backgrounds and inspect edges on light and dark surfaces. Export compressed WebP or PNG at
the largest useful display scale. Retain a small inset per atlas cell to prevent neighbouring pixels
bleeding into the crop. Measure the packed bytes. Record actual SPDX identifiers in `assetLicences`
and accurate art, audio, text and code disclosures in `bgc.json`.

## Make the illustration serve the move

- Load from `assets/` with `p.image('../assets/atlas.webp')`. Paint a recognisable fallback while loading
  and solid structural marks in High Contrast. Check the actual frame for failed loads and CSP errors.
- Derive edge connections, ownership anchors and legal targets from the same rotated geometry. Show a
  ghost of exactly what will land. If nothing fits, offer rotation and say why the board has no targets.
- Keep values and names in DOM labels. Give the selected object a distinct shape or outline. Use a
  result-specific `confirmLabel` such as “Pay 3 wool” and clear stale choices on a new decision.
- Prefer the default painting cache. A custom `look` must change with every visible fact, including
  owner, feature, facing and selection. Keep piece identities stable without revealing hidden objects.
- In `moments`, trace the scored feature or raise the amount won. Keep the result in the log and on
  the table with motion off. Audition short, rights-cleared sounds, check for silence and clipping,
  and play once per event through Kit's muted-aware audio. Avoid doubling the built-in dice cue.

## Check the whole decision

For a fresh frame with no pending move, test each layout against the real model in a bundled UI test.

```ts
for (const narrow of [false, true]) {
  const missing = unreachableMoves(msg.frame.legalMoves, local => model(msg, narrow, local).items)
  assert.deepEqual(missing, [])
}
```

Import `unreachableMoves` from `@boardgamecommons/presentation`. It follows finite local selections,
including cycles, and checks both move indices and payloads. Give it a finite set of selection keys.
Exercise every phase, first and last amount, simultaneous submissions, spectator and endgame. A reachable
item can still be covered. Play the hardest turn with touch and keyboard, check cancellation, then compare
Compatibility, PixiJS, High Contrast and Instant using `../bgc-visual-refine/SKILL.md`. Save the before
and after views with the seed and dimensions. Record what a new player could do unaided separately
from automated checks.
