---
name: bgc-components
description: Import or change a Board Game Commons game's component CSV and card images into src/cards.ts and assets/. Use when the cards, their columns or their images change.
---

# Board Game Commons components

The rules run in a sandbox with no file access, so cards live in `src/cards.ts` as data and images in `assets/`.
`bgc init` makes both from a CSV with `@boardgamecommons/tabletop`'s `importComponents`.

## CSV rules

- A header row; an `id` column (unique, non-empty) and an `image` column (a file name in `images/` beside the CSV).
- Every other column becomes a string in `fields`; the rules convert numbers themselves (`Number(card.fields.value)`).
- Quoted fields may hold commas and newlines.

## Import or re-import

```
bgc init <new-id> --template cards --csv <path/to/cards.csv>
```

It stops with the row number on a missing column, an empty or duplicate id, or a missing image. For a game folder
that already exists, init into a scratch folder and copy its `src/cards.ts` and `assets/` over; keep `GAME_ID`
and `GAME_NAME` as they were.

If a column changes meaning, update `rules.json` (state, actions or a decision card) and lock again
(`bgc-rules-schema`) before you change the engine.

## Done when

`src/cards.ts` holds one entry per CSV row, every image is in `assets/`, and
`bgc fuzz <game folder> --seeds 20 --json` still prints `{"leaks":0,"nondeterministic":0}`.
