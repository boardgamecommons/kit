// The GPU renderer for painted games: each look becomes one texture, each piece a sprite and a shadow, and motion.ts says
// where they are. Loaded on demand by painted(), so PixiJS stays out of the first download.
import { Container, Graphics, NineSliceSprite, Sprite, BitmapText, Texture, type Mesh, type MeshGeometry, type PerspectiveMesh } from 'pixi.js';
import { cardMesh, glow, lay, leaning, sheenMesh, shine } from './card-mesh.ts';
import { isMuted } from './sound.ts';
import { touchdown } from './feel.ts';
import { settle, Motion, type Pose, type SyncOptions } from './motion.ts';
import { onRefused, onSkip } from './motion-setting.ts';
import { explained, HAZE, litKey, makePaint, Paintings, SHADOW, softShadow, SPILL, spotIn, type Fx, type TableArt } from './paint.ts';
import type { Draw, DrawContext } from './pixi-stage.tsx';
import type { Item, Scene } from './scene.ts';
import { QUAKE, type Quake } from './shake.ts';
import { contact, fall } from './still.ts';
import { scaleFontSize } from './text-scale.ts';

interface Node { root: Container; shadow: NineSliceSprite | Sprite | null; art: Sprite; look: string; w: number; h: number; cast: 'none' | 'box' | 'cut';
  /** A card's: the shadow where it touches the felt, and what it is drawn with while it leans or catches the light. */
  contact: NineSliceSprite | null; mesh: PerspectiveMesh | null; sheen: Mesh<MeshGeometry> | null }
type Effect = (ms: number) => boolean;

const out = (t: number) => 1 - (1 - t) ** 3;

function dot(): HTMLCanvasElement {
  const c = document.createElement('canvas');
  c.width = c.height = 32;
  const g = c.getContext('2d')!;
  const glow = g.createRadialGradient(16, 16, 0, 16, 16, 16);
  glow.addColorStop(0, 'rgba(255,255,255,1)');
  glow.addColorStop(0.3, 'rgba(255,255,255,0.8)');
  glow.addColorStop(1, 'rgba(255,255,255,0)');
  g.fillStyle = glow;
  g.fillRect(0, 0, 32, 32);
  return c;
}

/** One stage's worth of state. It lives as long as the PixiJS application that made its layer. */
class Table<S extends Scene> {
  private board = new Sprite();
  /** Shadows of thick pieces at rest, under every piece, so tiles side by side never darken each other. */
  private low = new Container();
  private pieces = new Container({ sortableChildren: true });
  private lit = new Sprite();
  private litKey = '';
  private line = new Graphics();
  private lineKey = '';
  private top = new Container();
  private motion = new Motion();
  private nodes = new Map<string, Node>();
  private textures = new Map<string, Texture>();
  private casts = new Map<string, Texture>();
  private mark = new Container();
  private shadow = Texture.from(softShadow(), true);
  private spark = Texture.from(dot(), true);
  private light: Texture | null = null;
  private effects = new Set<Effect>();
  private paintings: Paintings<S> | null = null;
  private boardKey = '';
  private theme = '';
  private scene: S | null = null;
  private ctx!: DrawContext;
  private readonly art: TableArt<S>;

  constructor(layer: Container, art: TableArt<S>, ctx: DrawContext) {
    this.art = art;
    layer.addChild(this.board, this.low, this.pieces, this.lit, this.line, this.top);
    const beat = (t: { deltaMS: number }) => this.tick(t.deltaMS);
    ctx.ticker.add(beat);
    const { wake } = ctx;
    const shake = (e: Event) => (this.motion.shake((e as CustomEvent<Quake>).detail), wake());
    window.addEventListener(QUAKE, shake);
    const offs = art.card
      ? [
          ctx.pointer.follow((finger) => (this.motion.reach(finger), wake())),
          onRefused((id) => (this.motion.refuse(id), wake())),
          onSkip(() => (this.motion.finish(), this.scene && this.pose(), wake())),
        ]
      : [];
    layer.once('destroyed', () => {
      ctx.ticker.remove(beat);
      window.removeEventListener(QUAKE, shake);
      for (const off of offs) off();
      this.drop();
      this.shadow.destroy(true);
      this.spark.destroy(true);
      this.light?.destroy(true);
    });
  }

  /** True once nothing is moving, so there is nothing to draw until something changes. */
  get resting(): boolean {
    return !this.motion.busy && !this.effects.size;
  }

  private drop(): void {
    for (const t of [...this.textures.values(), ...this.casts.values()]) this.free(t);
    this.textures.clear();
    this.casts.clear();
    this.setImage(this.board, Texture.EMPTY);
    this.setImage(this.lit, Texture.EMPTY);
    this.boardKey = this.litKey = '';
  }

  private setImage(s: Sprite, t: Texture): void {
    const old = s.texture;
    s.texture = t;
    if (old !== Texture.EMPTY) this.free(old);
  }

  /** PixiJS swaps a sprite's texture inside its standing batch when it can, and that batch goes on naming the old texture. Moving a
   * node makes it build fresh batches before the next frame, so a freed texture is never bound. */
  private free(t: Texture): void {
    if (!this.top.destroyed) this.top.addChild(this.mark);
    t.destroy(true);
  }

  show(scene: S, ctx: DrawContext): void {
    const prev = this.scene;
    this.ctx = ctx;
    this.scene = scene;
    const theme = `${ctx.contrast}|${ctx.textScale}|${ctx.epoch}|${ctx.pixels.toFixed(3)}`;
    if (theme !== this.theme) {
      this.drop();
      for (const n of this.nodes.values()) n.shadow?.destroy(), n.root.destroy({ children: true });
      this.nodes.clear();
      this.paintings = new Paintings(this.art, makePaint(ctx.contrast, ctx.pixels, ctx.repaint, ctx.textScale), ctx.pixels);
      this.theme = theme;
    }
    const boardKey = `${scene.width}x${scene.height}|${this.art.boardKey?.(scene) ?? ''}`;
    if (boardKey !== this.boardKey) {
      this.setImage(this.board, Texture.from(this.paintings!.board(scene), true));
      this.board.setSize(scene.width, scene.height);
      this.boardKey = boardKey;
    }
    // Motion turned off, or a new layout: whatever was still playing is over, and a line half drawn is drawn.
    if (!ctx.motion && this.effects.size) this.lineKey = '';
    if ((!ctx.motion && this.effects.size) || (prev && (prev.width !== scene.width || prev.height !== scene.height))) {
      this.effects.clear();
      for (const c of this.top.removeChildren()) if (c !== this.mark) c.destroy({ children: true });
    }
    this.motion.sync(scene, prev, { muted: isMuted(), move: ctx.motion, drag: ctx.drag, hover: ctx.hover, height: (i) => this.art.height?.(i as S['items'][number]) ?? 1, card: this.art.card, reverse: this.art.reverse } as SyncOptions);
    this.pose();
    const looks = new Set([...this.nodes.values()].map((n) => n.look));
    this.paintings!.keep(looks, (l) => {
      for (const from of [this.textures, this.casts]) {
        const t = from.get(l);
        if (t) this.free(t);
        from.delete(l);
      }
    });
    this.explain(scene, ctx);
    this.path(scene, prev !== null);
    if (prev && prev !== scene) this.art.moments?.(scene, prev, this.fx);
  }

  private explain(scene: S, ctx: DrawContext): void {
    const item = explained(scene, ctx.hover);
    const key = litKey(scene, item);
    if (key === this.litKey) return;
    this.litKey = key;
    const lit = item && this.paintings!.preview(scene, item);
    this.setImage(this.lit, lit ? Texture.from(lit.canvas, true) : Texture.EMPTY);
    if (!lit) return;
    this.lit.position.set(lit.x, lit.y);
    this.lit.setSize(lit.w, lit.h);
  }

  /** The Scene's lit line. It runs along its places when it first appears in front of the player. */
  private path(scene: S, seen: boolean): void {
    const pts = scene.path?.through.map((s) => spotIn(scene, s)).filter((p) => p !== null) ?? [];
    const key = scene.path ? JSON.stringify([scene.path, pts, scene.width, this.ctx.contrast]) : '';
    if (key === this.lineKey) return;
    const arrives = seen && !this.lineKey && this.ctx.motion;
    this.lineKey = key;
    const g = this.line.clear();
    if (!scene.path) return;
    const { colour = '#ffe2a0', width = 9 } = scene.path;
    if (pts.length < 2) return;
    const run = (q: number, w: number, alpha: number) => {
      const end = q * (pts.length - 1);
      const i = Math.floor(end);
      g.moveTo(pts[0].x, pts[0].y);
      for (let k = 1; k <= i; k++) g.lineTo(pts[k].x, pts[k].y);
      if (i < pts.length - 1) g.lineTo(pts[i].x + (pts[i + 1].x - pts[i].x) * (end - i), pts[i].y + (pts[i + 1].y - pts[i].y) * (end - i));
      g.stroke({ width: w, color: colour, alpha, cap: 'round', join: 'round' });
    };
    const draw = (q: number) => {
      g.clear();
      if (!this.ctx.contrast) run(q, width * 2.6, 0.2);
      run(q, width * 0.6, 0.9);
    };
    if (!arrives) return draw(1);
    let age = 0;
    const ms = 220 + pts.length * 90;
    this.effects.add((dt) => {
      if (this.lineKey !== key) return true;
      age += dt;
      draw(Math.min(1, age / ms));
      return age >= ms;
    });
  }

  private texture(item: Item, look: string, pointed: boolean): Texture {
    let t = this.textures.get(look);
    if (!t) this.textures.set(look, (t = Texture.from(this.paintings!.piece(item, look, pointed), true)));
    return t;
  }

  private node(): Node {
    const root = new Container();
    const art = new Sprite({ anchor: 0.5 });
    root.addChild(art);
    this.pieces.addChild(root);
    return { root, shadow: null, art, look: '', w: 0, h: 0, cast: 'none', contact: null, mesh: null, sheen: null };
  }

  /** The shadow a piece's look calls for: a marker that becomes a stone gains one. */
  private cast(n: Node, item: Item): boolean {
    const height = this.art.height?.(item as S['items'][number]) ?? 1;
    const cast = height <= 0 || this.ctx.contrast ? 'none' : this.art.cut?.(item as S['items'][number]) ? 'cut' : 'box';
    if (cast === n.cast) return false;
    n.shadow?.destroy();
    n.cast = cast;
    const s = SHADOW.slice;
    n.shadow = cast === 'none' ? null : cast === 'cut' ? new Sprite() : new NineSliceSprite({ texture: this.shadow, leftWidth: s, rightWidth: s, topHeight: s, bottomHeight: s });
    if (n.shadow) n.root.addChildAt(n.shadow, 0);
    return true;
  }

  /** What only a card has: it is drawn in perspective while it leans, with the light on it, and has a tight shadow where it touches. */
  private card(n: Node, p: Pose, near: number): void {
    const tilted = leaning(p);
    if (tilted) {
      if (!n.mesh) n.root.addChildAt((n.mesh = cardMesh(n.art.texture)), n.root.getChildIndex(n.art));
      n.mesh.texture = n.art.texture;
      n.mesh.position.y = -p.up;
      lay(n.mesh, p, (n.w + SPILL * 2) * p.scale * near, (n.h + SPILL * 2) * p.scale * near);
    } else if (n.mesh) n.mesh = (n.mesh.destroy(), null);
    n.art.visible = !tilted;
    if (p.sheen && !this.ctx.contrast) {
      if (!n.sheen) n.root.addChild((n.sheen = sheenMesh((this.light ??= glow()))));
      n.sheen.position.y = -p.up;
      shine(n.sheen, p, n.w * p.scale * near, n.h * p.scale * near);
    } else if (n.sheen) n.sheen = (n.sheen.destroy(), null);
    const touches = p.lean !== undefined && n.shadow !== null;
    if (touches) {
      const s = SHADOW.slice;
      if (!n.contact) n.root.addChildAt((n.contact = new NineSliceSprite({ texture: this.shadow, leftWidth: s, rightWidth: s, topHeight: s, bottomHeight: s })), n.shadow!.parent === n.root ? 1 : 0);
      const c = contact(n.w, n.h, p.turn, p.up);
      n.contact.position.set(c.x, c.y);
      n.contact.scale.set(c.scale);
      [n.contact.width, n.contact.height, n.contact.alpha] = [c.w / c.scale, c.h / c.scale, c.alpha];
    } else if (n.contact) n.contact = (n.contact.destroy(), null);
  }

  private pose(): void {
    const live = new Set<string>();
    for (const p of this.motion.poses()) {
      live.add(p.id);
      let n = this.nodes.get(p.id);
      if (!n) this.nodes.set(p.id, (n = this.node()));
      const look = this.paintings!.look(p);
      if (this.cast(n, p.item) || n.look !== look) {
        n.art.texture = this.texture(p.item, look, p.pointed);
        if (n.shadow instanceof Sprite) {
          let t = this.casts.get(look);
          if (!t) this.casts.set(look, (t = Texture.from(this.paintings!.cast(p.item, look, p.pointed), true)));
          n.shadow.texture = t;
        }
        n.look = look;
        [n.w, n.h] = [p.item.w, p.item.h];
      }
      const near = 1 + p.up / 420;
      n.root.position.set(p.x, p.y);
      n.root.rotation = (p.tilt * Math.PI) / 180;
      n.root.alpha = p.alpha;
      if (n.root.zIndex !== p.z) n.root.zIndex = p.z;
      n.art.position.y = -p.up;
      n.art.setSize((n.w + SPILL * 2) * p.scale * near * Math.max(0.02, p.turn), (n.h + SPILL * 2) * p.scale * near);
      if (p.lean || n.mesh) this.card(n, p, near);
      if (n.shadow) n.shadow.visible = p.edge?.shadow !== null;
      n.art.tint = p.edge && !this.ctx.contrast ? Math.round(255 * (1 - p.edge.shade)) * 0x010101 : 0xffffff;
      if (n.shadow) {
        // The lamp is up and to the left: a higher piece throws a wider, fainter shadow further away.
        const height = this.art.height?.(p.item as S['items'][number]) ?? 1;
        const cut = n.shadow instanceof Sprite;
        const k = Math.max(0.22, Math.min(0.6, Math.min(n.w, n.h) / 130));
        const spread = cut ? HAZE + p.up * 0.35 : 5 + height * 3 + p.up * 0.35;
        const [w, h] = [(n.w + spread * 2) * p.scale * (p.edge?.shadow?.wide ?? Math.max(0.1, p.turn)), (n.h + spread * 2) * p.scale];
        if (n.shadow instanceof Sprite) n.shadow.setSize(w, h);
        else {
          n.shadow.scale.set(k);
          n.shadow.width = w / k;
          n.shadow.height = h / k;
        }
        const [fx, fy] = fall(p, height);
        n.shadow.position.set(fx - w / 2, fy - h / 2);
        n.shadow.alpha = 0.62 / (1 + p.up / 44);
        const under = height >= 2 && p.up < 1 && p.tilt === 0 && !p.edge;
        if (under) {
          if (n.shadow.parent !== this.low) this.low.addChild(n.shadow);
          n.shadow.position.set(n.shadow.x + p.x, n.shadow.y + p.y);
          n.shadow.alpha *= p.alpha;
        } else if (n.shadow.parent !== n.root) n.root.addChildAt(n.shadow, 0);
      }
    }
    for (const [id, n] of this.nodes)
      if (!live.has(id)) {
        n.shadow?.destroy();
        n.root.destroy({ children: true });
        this.nodes.delete(id);
      }
  }

  private tick(ms: number): void {
    const dt = ms * this.ctx.speed;
    if (this.motion.busy) {
      this.motion.tick(dt);
      this.pose();
    }
    if (this.scene) touchdown(this.motion.landings, this.scene.width);
    for (const e of this.effects) if (e(dt)) this.effects.delete(e);
  }

  /** Runs `step` with progress 0..1, then removes what it drew. */
  private play(node: Container, ms: number, step: (p: number) => void): void {
    this.top.addChild(node);
    let age = 0;
    step(0);
    this.effects.add((dt) => {
      if (node.destroyed) return true;
      age += dt;
      step(Math.min(1, age / ms));
      if (age < ms) return false;
      node.destroy({ children: true });
      return true;
    });
  }

  private at = (s: Parameters<Fx['ring']>[0]) => {
    const { motion, contrast, tier } = this.ctx;
    return !motion || contrast || tier === 'low' ? null : spotIn(this.scene!, s);
  };

  private fx: Fx = {
    burst: (at, { colour = '#ffe2a0', count = 18, reach = 70 } = {}) => {
      const p = this.at(at);
      if (!p) return;
      const box = new Container({ x: p.x, y: p.y });
      const n = this.ctx.tier === 'ultra' ? count : Math.ceil(count / 2);
      const bits = Array.from({ length: n }, (_, i) => {
        const s = new Sprite({ texture: this.spark, anchor: 0.5, tint: colour, blendMode: 'add' });
        const a = ((i + Math.random() * 0.7) / n) * Math.PI * 2;
        const far = reach * (0.45 + Math.random() * 0.55);
        box.addChild(s);
        return { s, dx: Math.cos(a) * far, dy: Math.sin(a) * far, size: 0.2 + Math.random() * 0.35 };
      });
      this.play(box, 720, (q) => {
        for (const b of bits) {
          b.s.position.set(b.dx * out(q), b.dy * out(q) + 26 * q * q);
          b.s.scale.set(b.size * (1 - q * 0.6));
          b.s.alpha = 1 - q * q;
        }
      });
    },
    ring: (at, { colour = '#ffe2a0', radius = 60 } = {}) => {
      const p = this.at(at);
      if (!p) return;
      const g = new Graphics({ x: p.x, y: p.y });
      this.play(g, 520, (q) => g.clear().circle(0, 0, 8 + (radius - 8) * out(q)).stroke({ width: 5 * (1 - q) + 0.5, color: colour, alpha: 1 - q }));
    },
    rise: (at, words, { colour = '#fff6dd', size = 34 } = {}) => {
      const p = this.at(at);
      if (!p) return;
      const label = new BitmapText({ text: words, anchor: 0.5, style: { fontFamily: 'system-ui, sans-serif', fontWeight: '800', fontSize: scaleFontSize(size, this.ctx.textScale), fill: colour, stroke: { color: '#1b120c', width: 5, join: 'round' } } });
      this.play(label, 1100, (q) => {
        label.position.set(p.x, p.y - 18 - 46 * out(q));
        label.scale.set(0.6 + 0.4 * settle(Math.min(1, q * 4)));
        label.alpha = q < 0.6 ? 1 : 1 - (q - 0.6) / 0.4;
      });
    },
  };
}

/** A PixiJS `draw` made from a game's painting. */
export function paintedDraw<S extends Scene>(art: TableArt<S>): Draw<S> {
  const tables = new WeakMap<Container, Table<S>>();
  return Object.assign(
    (layer: Container, scene: S, ctx: DrawContext) => {
      let t = tables.get(layer);
      if (!t) tables.set(layer, (t = new Table(layer, art, ctx)));
      t.show(scene, ctx);
    },
    { keepsPieces: true as const, resting: (layer: Container) => tables.get(layer)?.resting ?? true },
  );
}
