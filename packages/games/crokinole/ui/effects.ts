// Loaded only alongside the GPU stage. The shared painted renderer owns every playable object.
import { Container, Graphics, MeshRope, Particle, ParticleContainer, Point, Rectangle, Texture, type Ticker } from 'pixi.js';
import { along, type Draw, type DrawContext } from '@boardgamecommons/presentation';
import { DISC, PEGS, TICKS } from '../src/physics.ts';
import { COLOURS } from './art.ts';
import { placeOf, type CrokinoleScene } from './model.ts';

function animate(layer: Container, scene: CrokinoleScene, ctx: DrawContext) {
  const { board, sliding } = scene;
  const fx = layer.addChild(new Container({ eventMode: 'none' }));
  const canvas = document.createElement('canvas');
  canvas.width = 64;
  canvas.height = Math.ceil(DISC * board.k * 0.8);
  const g = canvas.getContext('2d')!;
  const fade = g.createLinearGradient(0, 0, 64, 0);
  fade.addColorStop(0, 'rgba(255,237,185,0)');
  fade.addColorStop(1, 'rgba(255,249,219,0.36)');
  g.fillStyle = fade;
  g.moveTo(0, canvas.height / 2);
  g.quadraticCurveTo(38, canvas.height * 0.35, 64, 0);
  g.lineTo(64, canvas.height);
  g.fill();
  const texture = Texture.from(canvas);
  const trails = scene.items.flatMap(({ track }) => {
    if (!track) return [];
    const points = Array.from({ length: 8 }, () => new Point());
    const rope = fx.addChild(new MeshRope({ texture, points }));
    rope.visible = false;
    return [{ rope, points, track }];
  });
  const dust = fx.addChild(new ParticleContainer<Particle>({
    texture: Texture.WHITE, boundsArea: new Rectangle(0, 0, scene.width, scene.height),
    dynamicProperties: { position: true, color: true },
  }));
  const rings: { ring: Graphics; start: number; force: number }[] = [];
  const sparks = sliding!.hits.flatMap(h => {
    const brass = h.kind === 'peg';
    if (!brass && (h.kind !== 'disc' || h.hard < 19000)) return [];
    const force = Math.min(1, h.hard / 57000);
    const at = placeOf(board, brass ? PEGS[h.b] : h);
    const ring = fx.addChild(new Graphics().circle(0, 0, DISC * board.k)
      .stroke({ color: brass ? 0xffd471 : 0xfff5da, width: brass ? 2 : 1.1 }));
    ring.position.copyFrom(at);
    ring.visible = false;
    rings.push({ ring, start: 1000 * h.at / TICKS, force });
    return Array.from({ length: Math.ceil(force * (brass ? 6 : 9)) }, (_, i) => {
      const angle = i * 2.4 + h.at;
      const radius = (720 + 230 * i) * (0.6 + force) * board.k;
      const particle = new Particle({
        texture: Texture.WHITE, tint: brass ? 0xffda80 : 0xffefd2, alpha: 0,
        rotation: angle, scaleX: (brass ? 4 : 2) / Texture.WHITE.width, scaleY: 1.5 / Texture.WHITE.height,
      });
      dust.addParticle(particle);
      return { particle, at, dx: Math.cos(angle) * radius, dy: Math.sin(angle) * radius, start: 1000 * h.at / TICKS };
    });
  });
  let age = 0;
  const update = (ticker: Ticker) => {
    age += ticker.deltaMS * ctx.speed;
    for (const { track, points, rope } of trails) {
      const head = along(track, age), tail = along(track, age - 54);
      rope.visible = Math.hypot(head.x - tail.x, head.y - tail.y) > DISC * board.k * 2;
      if (!rope.visible) continue;
      points.forEach((p, i) => {
        const { x, y } = along(track, age - 54 + i * 6);
        p.set(x, y);
      });
    }
    for (const { ring, start, force } of rings) {
      const t = (age + (sliding!.offset ?? 0) - start) / 175;
      ring.visible = t >= 0 && t < 1;
      if (!ring.visible) continue;
      ring.alpha = (1 - t) ** 2 * (0.5 + force / 2);
      ring.scale.set(0.32 + (1 - (1 - t) ** 2) * (1 + force * 1.7));
    }
    for (const { particle, at, dx, dy, start } of sparks) {
      const t = (age + (sliding!.offset ?? 0) - start) / 145;
      particle.alpha = t >= 0 && t < 1 ? 0.58 * (1 - t) : 0;
      if (!particle.alpha) continue;
      particle.x = at.x + dx * (1 - (1 - t) ** 2);
      particle.y = at.y + dy * (1 - (1 - t) ** 2);
    }
  };
  ctx.ticker.add(update);
  fx.once('destroyed', () => {
    ctx.ticker.remove(update);
    for (const { rope } of trails) rope.geometry.destroy();
    texture.destroy(true);
  });
  return fx;
}

// The shared renderer moves the same piece on to its side's stack after the drop.
function drop(layer: Container, scene: CrokinoleScene, ctx: DrawContext, owner: number) {
  const fx = layer.addChild(new Container({ eventMode: 'none' }));
  const { x, y, k } = scene.board;
  fx.position.set(x, y);
  const r = DISC * k;
  const glint = fx.addChild(new Graphics().circle(0, 0, r * 1.2).stroke({ color: 0xffdd77, width: 3 }));
  const coin = fx.addChild(new Graphics().circle(0, 0, r).fill(COLOURS.table.disc[owner])
    .circle(0, 0, r * 0.91).stroke({ color: 0xfce4b4, width: 1 })
    .circle(0, 0, r * 0.5).stroke({ color: COLOURS.table.ring[owner], width: 1.4 }));
  let age = 0;
  const update = (ticker: Ticker) => {
    age += ticker.deltaMS * ctx.speed;
    const t = Math.min(1, age / 260);
    coin.y = r * (t * t * 0.22 - Math.sin(t * Math.PI) * 0.23);
    coin.scale.set(1 - t * t * 0.48, 1 - Math.sin(t * Math.PI * 0.72) * 0.65);
    coin.alpha = 1 - t ** 3;
    glint.scale.set(1 + t * 0.42);
    glint.alpha = Math.sin(t * Math.PI);
    if (t === 1) ctx.ticker.remove(update);
  };
  ctx.ticker.add(update);
  fx.once('destroyed', () => ctx.ticker.remove(update));
  return fx;
}

export function decorate(draw: Draw<CrokinoleScene>): Draw<CrokinoleScene> {
  const playing = new WeakMap<Container, { key: string; layer: Container }>();
  return Object.assign((layer: Container, scene: CrokinoleScene, ctx: DrawContext) => {
    draw(layer, scene, ctx);
    const sunk = scene.items.find(i => i.kind === 'disc' && i.lies === 'hole');
    const key = ctx.motion && !ctx.contrast && ctx.tier !== 'low'
      ? scene.sliding ? `shot:${scene.sliding.key}` : sunk?.id : undefined;
    const old = playing.get(layer);
    if (old?.key === key) return;
    old?.layer.destroy({ children: true });
    playing.delete(layer);
    if (key !== undefined) playing.set(layer, { key, layer: sunk?.kind === 'disc'
      ? drop(layer, scene, ctx, sunk.owner) : animate(layer, scene, ctx) });
  }, { keepsPieces: true, resting: (layer: Container) => !playing.has(layer) && (draw.resting?.(layer) ?? true) });
}
