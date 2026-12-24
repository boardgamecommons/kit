---
name: bgc-art-direction
description: Record the designer's own visual direction for a Board Game Commons game in art-direction.json (atmosphere, lighting, materials, palette, type). Generates no art.
---

# Board Game Commons art direction

Use before `bgc-presentation` makes a table look like this game, or when the designer changes the look. The
direction is the designer's: ask, write it down, and don't invent a style or make any art. Art comes from the
designer’s own files or a separate commission. For a designer-approved ImageGen workflow, asset provenance
and play-size checks, use [production art](../bgc-presentation/production-art.md) in `bgc-presentation`.

## Ask the designer

1. Atmosphere: where the game is played and how it should feel (a lantern-lit tavern table, a cold observatory).
2. Lighting: warm or cool, soft or hard, from where.
3. Materials: the surfaces and pieces (felt, walnut, slate, linen card stock, glass beads).
4. Palette: 4 to 8 colours, each with the role it plays (table, seat 1, legal move, danger).
5. Typography: a display face and a text face the designer has the licence for, or the system font.

## Write art-direction.json

```json
{
  "atmosphere": "lantern-lit tavern table",
  "lighting": { "temperature": "warm", "quality": "soft", "from": "top left" },
  "materials": ["green baize", "walnut rim", "linen card stock"],
  "palette": [{ "role": "table", "hex": "#1f513b" }, { "role": "seat-1", "hex": "#c2462b", "shape": "triangle" }],
  "typography": { "display": "system-ui", "text": "system-ui" }
}
```

## Check the palette in greyscale

State before spectacle: a player must tell pieces and seats apart without colour. For every two palette colours
that mean different things, compare their relative luminance (WCAG 2.2); keep the contrast ratio at 3:1 or more, or
give each a different `shape`. Text colours need 4.5:1 against what they sit on. Report each failing pair to the
designer with a suggested fix; don't change their colours yourself.

Fonts and any third-party art need a licence the designer holds; record it beside the file. Set `bgc.json`'s `ai`
disclosure honestly. Run `bgc fuzz <game folder> --seeds 20 --json` after any change to `src/` so the rules stay clean.

## Done when

`art-direction.json` holds the designer's answers, every meaning pair passes the greyscale check or has a shape,
and the designer has read it. Next: `bgc-presentation`, which reads it.
