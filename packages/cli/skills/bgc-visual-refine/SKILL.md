---
name: bgc-visual-refine
description: Audit a pushed Board Game Commons table at four viewports, High Contrast and Compatibility for axe, clipping, 44 px targets and feedback pacing, then fix ui/.
---

# Board Game Commons visual refine

Use after `bgc-presentation`, before sharing a version. Start a local table with `bgc dev` (or push to an existing
Reference host):

```
bgc dev <game folder>
bgc push <game folder> --registry <url> --json
```

Open the link in a browser you can drive (Playwright, or Chrome DevTools MCP if you have it), take a seat, and
check each case below. Fix what fails in `ui/`, push a new version, and check again.

## Cases

| Case | How |
| ---- | --- |
| Desktop | 1440x900 |
| Tablet | 768x1024 |
| Phone | 375x812, with touch |
| Phone, landscape | 844x390, with touch |
| High Contrast | `prefers-contrast: more` (Playwright `contrast: 'more'`), and High contrast in the Display menu |
| Compatibility | browser started with `--disable-webgl`, or Compatibility in the Display menu |
| Pacing | the shell's Animation setting at 1x, 2x and Instant |

## In every case

- Every rule in `../bgc-presentation/table-design-rules.md` holds. In particular, game actions use the in-world object (no
  text button that copies a card, ballot or seat), the chrome is one row at compact width, and every label is sharp DOM text.

- axe-core on the game frame: 0 Critical and 0 Serious violations.
- Nothing clipped and no sideways page scroll, outside an element marked `data-scroll-x`.
- Every button at least 44x44 px on a phone; every legal move reachable by Tab and Enter.
- The status line answers whose turn it is and what the player can do, within 2 seconds of a move.
- Feedback (motion, sound, particles) finishes inside its animation setting, and Instant shows no motion.
- The PixiJS stage and the Compatibility renderer show the same pieces in the same places: they read one model.
- The browser console is empty: a CSP refusal there means something fetched or evaluated code.

A difference between the two renderers is a bug in a renderer, not a reason for a second model. A layout that only
fits by shrinking targets needs `minWidth` on the `Scene` and a scrolling stage instead.

## Done when

Every case passes, with a screenshot of each saved beside the game, and `bgc fuzz <game folder> --seeds 20 --json`
still prints `{"leaks":0,"nondeterministic":0}`. Next: `bgc-verify-and-push`.
