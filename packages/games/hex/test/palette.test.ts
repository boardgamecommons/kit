import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { build } from 'esbuild';
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { Container, Text } from 'pixi.js';
import { createRng, TOKENS_CSS } from '@boardgamecommons/core';
import hex from '../src/index.ts';

type ThemeName = 'light' | 'dark' | 'hc-light' | 'hc-dark';

function parseVars(block: string): Record<string, string> {
  const vars: Record<string, string> = {};
  for (const m of block.matchAll(/(--bgc-[a-z0-9-]+)\s*:\s*([^;!}]+)/gi)) {
    vars[m[1].trim()] = m[2].trim();
  }
  return vars;
}

/** Extracts the four Kit theme token maps directly from TOKENS_CSS. */
function kitThemes(): Record<ThemeName, { tokens: Record<string, string>; contrast: boolean }> {
  const lightMatch = /:root\s*\{([^}]*)\}/.exec(TOKENS_CSS);
  const darkMatch = /@media\s*\(prefers-color-scheme:\s*dark\)\s*\{\s*:root\s*\{([^}]*)\}/.exec(TOKENS_CSS);
  const hcLightMatch = /:root\[data-contrast="more"\][^{]*\{([^}]*)\}/.exec(TOKENS_CSS);
  const hcDarkMatch = /:root\[data-contrast="more"\][\s\S]*?@media\s*\(prefers-color-scheme:\s*dark\)\s*\{[^{]*\{([^}]*)\}/.exec(TOKENS_CSS);

  assert.ok(lightMatch && darkMatch && hcLightMatch && hcDarkMatch, 'failed to extract all four theme blocks from TOKENS_CSS');

  const light = parseVars(lightMatch[1]);
  const dark = { ...light, ...parseVars(darkMatch[1]) };
  const hcLight = { ...light, ...parseVars(hcLightMatch[1]) };
  const hcDark = { ...dark, ...parseVars(hcDarkMatch[1]) };

  return {
    light: { tokens: light, contrast: false },
    dark: { tokens: dark, contrast: false },
    'hc-light': { tokens: hcLight, contrast: true },
    'hc-dark': { tokens: hcDark, contrast: true },
  };
}

/** Bundles Hex's UI modules with esbuild so Node can test TSX and PixiJS draw() directly. */
async function loadUi() {
  const dir = mkdtempSync(join(import.meta.dirname, '.tmp-palette-'));
  try {
    const entry = join(import.meta.dirname, '..');
    await build({
      entryPoints: {
        model: join(entry, 'ui/model.ts'),
        compat: join(entry, 'ui/compat.tsx'),
        draw: join(entry, 'ui/draw.ts'),
      },
      outdir: dir,
      bundle: true,
      format: 'esm',
      platform: 'node',
      jsx: 'automatic',
      external: ['react', 'react-dom', 'pixi.js', '@boardgamecommons/core', '@dnd-kit/core', '@base-ui/react', 'howler', 'motion'],
      loader: { '.css': 'empty', '.wav': 'empty' },
    });
    const modelMod = await import(pathToFileURL(join(dir, 'model.js')).href);
    const compatMod = await import(pathToFileURL(join(dir, 'compat.js')).href);
    const drawMod = await import(pathToFileURL(join(dir, 'draw.js')).href);
    return {
      ...modelMod,
      Compat: compatMod.Compat,
      draw: drawMod.draw,
      cleanup: () => rmSync(dir, { recursive: true, force: true }),
    };
  } catch (err) {
    rmSync(dir, { recursive: true, force: true });
    throw err;
  }
}

function sampleScene(modelFn: (msg: any) => any) {
  const rng = createRng('palette-test');
  let state = hex.setup({ seats: ['s0', 's1'], rng }) as any;
  state = (hex.applyMove(state, 's0', { kind: 'place', q: 3, r: 3 }, rng) as any).state;
  state = (hex.applyMove(state, 's1', { kind: 'place', q: 5, r: 4 }, rng) as any).state;
  const frame = {
    view: state,
    seat: 's0',
    seats: ['s0', 's1'],
    bots: ['s1'],
    activeSeats: hex.activeSeats(state),
    legalMoves: hex.getLegalMoves(state, 's0'),
  };
  return modelFn({ frame, pending: { kind: 'place', q: 4, r: 4 } });
}

function withTokens<T>(tokens: Record<string, string>, fn: () => T): T {
  const prevDoc = (globalThis as any).document;
  const prevStyle = (globalThis as any).getComputedStyle;
  (globalThis as any).document = { documentElement: {} };
  (globalThis as any).getComputedStyle = () => ({
    getPropertyValue: (name: string) => tokens[name] ?? '',
  });
  try {
    return fn();
  } finally {
    if (prevDoc === undefined) delete (globalThis as any).document;
    else (globalThis as any).document = prevDoc;
    if (prevStyle === undefined) delete (globalThis as any).getComputedStyle;
    else (globalThis as any).getComputedStyle = prevStyle;
  }
}

test('boardPalette meets WCAG 2.2 contrast ratios across all four Kit theme modes', async () => {
  const ui = await loadUi();
  try {
    const themes = kitThemes();
    for (const [name, { tokens, contrast }] of Object.entries(themes) as [ThemeName, { tokens: Record<string, string>; contrast: boolean }][]) {
      const p = ui.boardPalette((k: string) => tokens[k] ?? '', contrast);

      // Edge rails against board surface (and PixiJS gradient endpoints): >= 3:1
      for (const seat of [0, 1] as const) {
        for (const bg of [p.board, p.boardStart, p.boardEnd]) {
          const ratio = ui.contrastRatio(p.seat[seat], bg);
          assert.ok(ratio >= 3, `${name}: seat ${seat} rail (${p.seat[seat]}) vs board (${bg}) is ${ratio.toFixed(2)}:1 < 3:1`);
        }
        // Stones against legal, non-legal, and selected cells: >= 3:1
        for (const cellFill of [p.cellLegal, p.cell, p.cellSelected]) {
          const ratio = ui.contrastRatio(p.seat[seat], cellFill);
          assert.ok(ratio >= 3, `${name}: seat ${seat} stone (${p.seat[seat]}) vs cell (${cellFill}) is ${ratio.toFixed(2)}:1 < 3:1`);
        }
        // Stone interior mark against stone fill: >= 4.5:1
        const markRatio = ui.contrastRatio(p.stoneMark[seat], p.seat[seat]);
        assert.ok(markRatio >= 4.5, `${name}: seat ${seat} stone mark (${p.stoneMark[seat]}) vs stone (${p.seat[seat]}) is ${markRatio.toFixed(2)}:1 < 4.5:1`);
      }

      // Cell strokes against legal and non-legal cells: >= 3:1
      for (const cellFill of [p.cellLegal, p.cell]) {
        const strokeRatio = ui.contrastRatio(p.cellStroke, cellFill);
        assert.ok(strokeRatio >= 3, `${name}: cell stroke (${p.cellStroke}) vs cell (${cellFill}) is ${strokeRatio.toFixed(2)}:1 < 3:1`);
      }

      // Selected stroke against selected cell and legal dot against legal cell: >= 3:1
      const selRatio = ui.contrastRatio(p.cellSelectedStroke, p.cellSelected);
      assert.ok(selRatio >= 3, `${name}: selected stroke (${p.cellSelectedStroke}) vs selected cell (${p.cellSelected}) is ${selRatio.toFixed(2)}:1 < 3:1`);
      const dotRatio = ui.contrastRatio(p.legalDot, p.cellLegal);
      assert.ok(dotRatio >= 3, `${name}: legal dot (${p.legalDot}) vs legal cell (${p.cellLegal}) is ${dotRatio.toFixed(2)}:1 < 3:1`);

      // Coordinate labels against board background: >= 4.5:1
      for (const bg of [p.board, p.boardStart, p.boardEnd]) {
        const labelRatio = ui.contrastRatio(p.label, bg);
        assert.ok(labelRatio >= 4.5, `${name}: label (${p.label}) vs board (${bg}) is ${labelRatio.toFixed(2)}:1 < 4.5:1`);
      }

      // High-luminance dark-theme stones use dark interior marks; light-theme stones use white interior marks.
      if (name === 'dark' || name === 'hc-dark') {
        assert.deepEqual(p.stoneMark, ['#000000', '#000000'], `${name}: bright stones should use black interior marks`);
      } else {
        assert.deepEqual(p.stoneMark, ['#ffffff', '#ffffff'], `${name}: dark stones should use white interior marks`);
      }
    }
  } finally {
    ui.cleanup();
  }
});

test('SVG Compatibility renderer uses theme palette and emits rail shape markers on all four edges', async () => {
  const ui = await loadUi();
  try {
    const scene = sampleScene(ui.model);
    const themes = kitThemes();
    for (const [name, { tokens, contrast }] of Object.entries(themes) as [ThemeName, { tokens: Record<string, string>; contrast: boolean }][]) {
      const palette = ui.boardPalette((k: string) => tokens[k] ?? '', contrast);
      const markup = withTokens(tokens, () => renderToStaticMarkup(createElement(ui.Compat, { scene, contrast })));

      // Board fill, cell stroke, and label colour follow the active theme palette (no hardcoded #1c2026 / #596372).
      assert.ok(markup.includes(`fill="${palette.board}"`), `${name}: SVG should fill board with ${palette.board}`);
      assert.ok(markup.includes(`stroke="${palette.cellStroke}"`), `${name}: SVG should stroke cells with ${palette.cellStroke}`);
      assert.ok(markup.includes(`fill="${palette.label}"`), `${name}: SVG should fill labels with ${palette.label}`);
      assert.ok(!markup.includes('#1c2026'), `${name}: SVG must not hardcode #1c2026`);
      assert.ok(!markup.includes('#596372'), `${name}: SVG must not hardcode #596372`);

      // Rail markers: hollow circles on top/bottom rails, hollow squares on left/right rails.
      const circles = markup.match(/data-rail-marker="circle"/g) ?? [];
      const squares = markup.match(/data-rail-marker="square"/g) ?? [];
      assert.equal(circles.length, 6, `${name}: expected 6 circle rail markers (3 top + 3 bottom)`);
      assert.equal(squares.length, 6, `${name}: expected 6 square rail markers (3 left + 3 right)`);
      for (const edge of ['top', 'bottom', 'left', 'right']) {
        assert.ok(markup.includes(`data-rail-edge="${edge}"`), `${name}: missing rail markers on ${edge} edge`);
      }
    }
  } finally {
    ui.cleanup();
  }
});

test('PixiJS renderer emits matching rail shape markers and theme-paired label colours', async () => {
  const ui = await loadUi();
  try {
    const scene = sampleScene(ui.model);
    const themes = kitThemes();
    for (const [name, { tokens, contrast }] of Object.entries(themes) as [ThemeName, { tokens: Record<string, string>; contrast: boolean }][]) {
      const palette = ui.boardPalette((k: string) => tokens[k] ?? '', contrast);
      const layer = new Container();
      withTokens(tokens, () => {
        ui.draw(layer, scene, {
          tier: 'low',
          drag: null,
          texture: () => null,
          textScale: 1,
          contrast,
        });
      });

      const markerContainer = layer.children.find((c) => c.label === 'hex-rail-markers') as Container | undefined;
      assert.ok(markerContainer, `${name}: PixiJS layer should contain hex-rail-markers`);
      const labels = markerContainer.children.map((c) => c.label);
      assert.equal(labels.filter((l) => l.endsWith(':circle')).length, 6, `${name}: expected 6 circle rail markers in PixiJS`);
      assert.equal(labels.filter((l) => l.endsWith(':square')).length, 6, `${name}: expected 6 square rail markers in PixiJS`);
      for (const edge of ['top', 'bottom', 'left', 'right']) {
        assert.ok(labels.some((l) => l.includes(`:${edge}:`)), `${name}: missing PixiJS rail markers on ${edge} edge`);
      }

      // Check coordinate labels use the active theme's label ink.
      const texts: Text[] = [];
      const collect = (node: Container) => {
        for (const ch of node.children) {
          if (ch instanceof Text) texts.push(ch);
          else if (ch instanceof Container) collect(ch);
        }
      };
      collect(layer);
      assert.ok(texts.length === scene.n * 2, `${name}: expected ${scene.n * 2} coordinate labels`);
      for (const t of texts) {
        assert.equal(String(t.style.fill).toLowerCase(), palette.label.toLowerCase(), `${name}: PixiJS label colour should match palette.label`);
      }
    }
  } finally {
    ui.cleanup();
  }
});
