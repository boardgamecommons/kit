// The PixiJS v8 stage. The frame CSP has no unsafe-eval, so PixiJS comes in through pixi.js/unsafe-eval, and no
// connect-src, so nothing uses the Assets loader (it fetches): images load as <img> and become Texture.from(img).
// Read node_modules/pixi.js/skills/pixijs/SKILL.md before changing PixiJS code.
import 'pixi.js/unsafe-eval';
import 'pixi.js/accessibility';
import 'pixi.js/events';
import { AccessibilitySystem, Application, Container, EventSystem, Graphics, Sprite, Texture, Ticker, UPDATE_PRIORITY, extensions } from 'pixi.js';
import { useEffect, useRef } from 'react';
import { image, imagesReady } from './images.ts';
import { motionOff, motionSpeed } from './motion-setting.ts';
import type { Pointer } from './pointer.ts';
import { DPR, frameWatch, type Tier } from './quality.ts';
import type { Drag } from './hand.ts';
import type { Scene } from './scene.ts';

// The DOM mirror owns accessible input, including on touch devices.
extensions.remove(AccessibilitySystem, EventSystem);
// PixiJS's own chores run on this ticker, every frame for ever. The stage starts and stops it with its own.
Ticker.system.autoStart = false;
/** A custom stage with nothing animated of its own goes on drifting its motes this long after the last change, in ms. */
const DRIFT_MS = 4000;

export interface DrawContext {
  tier: Exclude<Tier, 'compatibility'>;
  drag: Drag;
  /** A loaded image as a texture, or null until it arrives (the stage redraws then). */
  texture(src: string): Texture | null;
  /** Root text size over 16 px, so canvas text follows the player's text setting. */
  textScale: number;
  /** High Contrast is on: draw solid fills and strong outlines, and skip glows and soft shadows. */
  contrast: boolean;
  /** False under reduced motion and Instant. */
  motion: boolean;
  /** 2 when the player asked for double speed. */
  speed: number;
  /** Id of the item under the pointer or keyboard focus. */
  hover: string | null;
  /** Device pixels in one scene unit. */
  pixels: number;
  /** Goes up when everything must be painted again: a theme change, or a picture that arrived. */
  epoch: number;
  repaint(): void;
  /** The stage stops drawing once nothing moves. Call this when something starts to, other than by a new Scene. */
  wake(): void;
  pointer: Pointer;
  ticker: Ticker;
}
/** Draws a Scene into a layer. The layer is emptied before each call, unless `keepsPieces` says the function looks after its own. */
export type Draw<S extends Scene> = ((layer: Container, scene: S, ctx: DrawContext) => void) & {
  keepsPieces?: boolean;
  /** Whether everything it drew into the layer is still. Without it, a stage sleeps only if `draw` added nothing to the ticker. */
  resting?(layer: Container): boolean;
};

const textures = new Map<string, Texture>();
/** Stages that draw with those textures: a change of tier starts the new one before the old one has gone. */
let stages = 0;

/** Images become textures without the Assets loader, which fetches and so breaks under connect-src 'none'. */
function load(src: string, done: () => void): Texture | null {
  const img = image(src, done);
  if (!img) return null;
  let t = textures.get(src);
  if (!t) textures.set(src, (t = Texture.from(img)));
  return t;
}

/** Floating motes over the table: many on Ultra, a few on Standard, none on Low. */
function ambient(app: Application, tier: DrawContext['tier'], width: () => number, height: () => number) {
  const count = { ultra: 36, standard: 12, low: 0 }[tier];
  if (!count) return null;
  const dot = app.renderer.generateTexture(new Graphics().circle(0, 0, 3).fill({ color: 0xfff3d6 }));
  const layer = new Container();
  app.stage.addChild(layer);
  const motes = Array.from({ length: count }, (_, i) => {
    const s = new Sprite(dot);
    s.anchor.set(0.5);
    s.alpha = 0.08 + (i % 5) * 0.04;
    s.scale.set(0.5 + (i % 3) * 0.35);
    s.position.set(Math.random() * width(), Math.random() * height());
    layer.addChild(s);
    return { s, vx: (Math.random() - 0.5) * 0.15, vy: -0.08 - Math.random() * 0.15 };
  });
  const reducedMotion = matchMedia('(prefers-reduced-motion: reduce)');
  app.ticker.add((t) => {
    layer.visible = !reducedMotion.matches && document.documentElement.dataset.motion !== 'off';
    if (!layer.visible) return;
    for (const m of motes) {
      m.s.x = (m.s.x + m.vx * t.deltaTime + width()) % width();
      m.s.y = m.s.y + m.vy * t.deltaTime;
      if (m.s.y < -4) m.s.y = height() + 4;
    }
  });
  return dot;
}

export interface StageProps<S extends Scene> { scene: S; draw: Draw<S>; tier: DrawContext['tier']; drag: Drag; contrast: boolean; pointer: Pointer; textScale: number; onSlower: (t: Tier) => void; onDrawn: (drawn: boolean) => void }

/** Draws `scene` with `draw` into a canvas the size of its parent. `onSlower` hears when frames call for a lower tier.
 * `onDrawn` hears true once the canvas shows the scene, and false when it has gone: PixiJS takes a while to start. */
export function PixiStage<S extends Scene>({ scene, draw, tier, drag, contrast, pointer, textScale, onSlower, onDrawn }: StageProps<S>) {
  const host = useRef<HTMLDivElement>(null);
  const live = useRef<{ app: Application; layer: Container; scheduleTextureSync: () => void; wake: () => void } | null>(null);
  const latest = useRef({ scene, draw, drag, contrast, textScale, onSlower, onDrawn });
  latest.current = { scene, draw, drag, contrast, textScale, onSlower, onDrawn };
  const epoch = useRef(0);
  const slower = (t: Tier) => latest.current.onSlower(t);

  const redraw = () => {
    const l = live.current;
    if (!l) return;
    const { scene, draw, drag, contrast, textScale } = latest.current;
    if (!draw.keepsPieces) for (const c of l.layer.removeChildren()) c.destroy({ children: true });
    const scale = l.app.screen.width / scene.width;
    l.layer.scale.set(scale);
    draw(l.layer, scene, {
      tier, drag, texture: (src) => load(src, redraw), textScale, contrast,
      motion: !motionOff(), speed: motionSpeed(), hover: pointer.id, pixels: scale * l.app.renderer.resolution, epoch: epoch.current, repaint, wake: l.wake, pointer, ticker: l.app.ticker,
    });
    l.scheduleTextureSync();
    l.wake();
  };
  const repainting = useRef(0);
  // Pictures arrive in bursts; one new painting covers them all.
  const repaint = () => {
    repainting.current ||= requestAnimationFrame(() => {
      repainting.current = 0;
      epoch.current++;
      redraw();
    });
  };

  useEffect(() => {
    const app = new Application();
    stages++;
    let gone = false;
    let started = false;
    let dot: Texture | null = null;
    let table: Container | null = null;
    let [sleep, wake] = [() => {}, () => {}];
    let lastWritten: number | null = null;
    let syncQueued = false;
    // How many image textures the last frame drew with: checks read it to prove assets/ upload to the GPU.
    const scheduleTextureSync = () => {
      if (gone || syncQueued || imagesReady() === lastWritten) return;
      syncQueued = true;
      app.ticker.addOnce(
        () => {
          syncQueued = false;
          if (gone || !host.current) return;
          if (imagesReady() !== lastWritten) {
            host.current.dataset.textures = String(imagesReady());
            lastWritten = imagesReady();
          }
        },
        null,
        UPDATE_PRIORITY.UTILITY,
      );
    };
    const ready = app
      .init({ autoStart: false, resizeTo: host.current!, backgroundAlpha: 0, antialias: tier !== 'low', resolution: Math.min(devicePixelRatio, DPR[tier]), autoDensity: true, preference: 'webgl' })
      .then(() => {
        started = true;
        if (gone) return;
        app.canvas.setAttribute('aria-hidden', 'true');
        app.canvas.addEventListener('webglcontextlost', () => slower('compatibility'));
        host.current!.append(app.canvas);
        const layer = (table = new Container());
        app.stage.addChild(layer);
        if (!latest.current.draw.keepsPieces) dot = ambient(app, tier, () => app.screen.width, () => app.screen.height);
        layer.eventMode = 'none';
        const watch = frameWatch(tier, slower);
        /** Nothing has been drawn since the last change, and the first frame after a sleep says nothing of how fast this device is. */
        let [stale, woken, since] = [true, true, 0];
        app.ticker.add(
          (t) => {
            stale = false;
            if (!woken) watch(t.deltaMS);
            woken = false;
          },
          null,
          UPDATE_PRIORITY.INTERACTION,
        );
        // Last of all, once this frame has been drawn.
        app.ticker.add(
          () => {
            const { draw } = latest.current;
            const still = draw.resting ? draw.resting(layer) : app.ticker.count <= own && performance.now() - since > DRIFT_MS;
            if (still && !stale) sleep();
          },
          null,
          UPDATE_PRIORITY.UTILITY - 1,
        );
        const own = app.ticker.count;
        sleep = () => {
          app.stop();
          Ticker.system.stop();
          host.current?.setAttribute('data-asleep', '');
        };
        wake = () => {
          [stale, since] = [true, performance.now()];
          if (gone || document.hidden || app.ticker.started) return;
          woken = true;
          host.current?.removeAttribute('data-asleep');
          Ticker.system.start();
          app.start();
        };
        live.current = { app, layer, scheduleTextureSync, wake };
        app.renderer.on('resize', redraw);
        redraw();
        // UTILITY runs after the ticker has rendered, so by then the canvas holds the scene.
        app.ticker.addOnce(() => !gone && latest.current.onDrawn(true), null, UPDATE_PRIORITY.UTILITY);
      })
      .catch(() => slower('compatibility'));
    const seen = () => (document.hidden ? sleep() : wake());
    document.addEventListener('visibilitychange', seen);
    const resize = new ResizeObserver(() => live.current?.app.queueResize());
    resize.observe(host.current!);
    return () => {
      gone = true;
      latest.current.onDrawn(false);
      resize.disconnect();
      document.removeEventListener('visibilitychange', seen);
      live.current = null;
      ready.then(() => {
        if (!--stages) {
          for (const t of textures.values()) t.destroy(true);
          textures.clear();
        }
        if (!started) return;
        dot?.destroy(true);
        // Before the app: a painted table lets go of the app's ticker, which the app destroys first.
        table?.destroy({ children: true });
        app.destroy({ removeView: true }, { children: true });
      });
    };
  }, [tier]);

  useEffect(redraw, [scene, draw, drag, contrast, textScale]);
  useEffect(() => pointer.listen(() => latest.current.draw.keepsPieces && redraw()), [pointer]);

  useEffect(() => {
    const scheme = matchMedia('(prefers-color-scheme: dark)');
    const more = matchMedia('(prefers-contrast: more)');
    scheme.addEventListener('change', repaint);
    more.addEventListener('change', repaint);
    window.addEventListener('bgc:settings', redraw);
    return () => {
      scheme.removeEventListener('change', repaint);
      more.removeEventListener('change', repaint);
      window.removeEventListener('bgc:settings', redraw);
    };
  }, [tier]);

  return <div ref={host} className="stage-canvas" />;
}
