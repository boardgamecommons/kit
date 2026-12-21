---
name: bgc-presentation
description: Build or change a Board Game Commons game's table in ui/ on the React 19 + Base UI + PixiJS v8 stack, with one model read by the stage, the Compatibility renderer and the mirror.
---

# Board Game Commons presentation

Use whenever `ui/` changes. Independent of the rules skills, but the engine's `projectView` is what the table shows,
so build the engine first. `bgc init` gives a working table (Suit Streak); change it, don't start over.

The stack is fixed (ADR 0005): React 19, Base UI (`@base-ui/react`), Motion (`motion/react`), `@dnd-kit/core`,
Howler.js and PixiJS v8. **Never replace it with a plain HTML/CSS page**, and never write a second game for devices
without WebGL: the Compatibility renderer draws the same model.

Read `table-design-rules.md` beside this file first: game actions are played on in-world objects, chrome is pressed,
and text lives in DOM. Then, before any PixiJS code, read the upstream skill `node_modules/pixi.js/skills/pixijs/SKILL.md` and the topic files
it routes you to. Don't copy it here.

## The files

| File | Owns |
| ---- | ---- |
| `ui/model.ts` | The semantic presentation model: frame in, `Scene` out (items with position, size, label, move, selection). Every decision about what shows lives here. |
| `ui/draw.ts` | PixiJS: draws the `Scene` onto the stage. Effects follow `ctx.tier` and `ctx.contrast`. Loaded on demand, so only PixiJS code goes here. |
| `ui/compat.tsx` | Compatibility renderer: the same `Scene` as SVG. Draws only. |
| `ui/hud.tsx` | Text the player reads (scores, seats), as DOM in `rem`. |
| `ui/main.ts` | Wires them into `mount()` (`stage: () => import('./draw.ts')`), and plays sounds in `onFrame`. |
| `@boardgamecommons/presentation` | Shared shell, mirror, Pixi stage, Adaptive Quality, sound, imported by every game at the Kit's version. To change a file for one game, copy it into `ui/` and import the copy. |

## Rules

- Change `model.ts` first, then both renderers. If one renderer needs a fact the other lacks, it belongs in the model.
- Every item a player can try gets `move` (and `moveIndex` when legal). The mirror turns it into a real button over the
  stage, at least 44 px, with `data-move-index`; the shell explains a refused move. Set `minWidth` on the `Scene` when
  small targets would otherwise shrink below 44 px on a phone.
- Every drag has a tap: set `draggable` and `dropTarget`, never make drag the only way.
- The game frame's CSP has no `unsafe-eval`, no `connect-src` and no `media-src`:
  - import PixiJS through `pixi.js/unsafe-eval` (`@boardgamecommons/presentation`'s stage does);
  - never use `Assets.load`, which fetches: get textures with `ctx.texture(src)`, which loads an `<img>` with
    `crossOrigin = 'anonymous'` and calls `Texture.from(img)`. The frame's origin is opaque, so its own `assets/` are
    cross-origin; without `crossOrigin` WebGL refuses them ("contains cross-origin data");
  - import sounds (`import hit from './hit.wav'`): `bgc push` bundles them as `data:` URIs that Howler decodes with
    Web Audio. Never `html5: true`.
- Colours come from `--bgc-*` tokens or the game's own palette (`bgc-art-direction`); pair every colour with a shape.
- PixiJS loads only when a GPU tier first draws (`ui/index.html` loads `main.js` as a module, so `bgc push` splits it
  at `import()`). Nothing outside `draw.ts` may import `draw.ts` or `pixi.js`: put colours and helpers both
  renderers share in `model.ts`, or PixiJS returns to the first download.
- High Contrast: the Display menu's toggle (the OS setting by default) switches the `--bgc-*` tokens, rings every
  legal target in the mirror, and redraws the stage with `ctx.contrast`; drop glows and soft fills when it is on.
- Canvas text scales by `ctx.textScale`, so the player's text setting reaches it.
- Adaptive Quality: `ctx.tier` is `ultra`, `standard` or `low`; turn off blur, particles and gradients as it drops.
  Software WebGL and slow frames go to Compatibility on their own; players override it in the Display menu.

## Check

```
bgc fuzz <game folder> --seeds 20 --json
bgc dev <game folder>
bgc push <game folder> --registry <url> --json
```

`bgc dev` starts a local Reference host, pushes the game, seats bots, and prints a table link; use `bgc push` when
targeting an existing host. Open the link, take a seat and play a move. Then check the Compatibility renderer: run the
browser with `--disable-webgl`, or choose Compatibility in the Display menu.

## Done when

The pushed table draws on the PixiJS stage and on the Compatibility renderer from one model, a move can be made by
tap and by keyboard, and the browser console is empty. Next: `bgc-visual-refine`.
