// Loaded only alongside the GPU stage. The shared painted renderer owns every playable object.
import { Container, MeshRope, Particle, ParticleContainer, Point, Rectangle, Texture, type Ticker } from 'pixi.js';
import { along, type Draw, type DrawContext } from '@boardgamecommons/presentation';
import { DISC, HOLE, RING, TICKS } from '../src/physics.ts';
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
  g.fillRect(0, 0, 64, canvas.height);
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
  const sparks = sliding!.hits.flatMap(h => {
    if (h.hard < 21000 || (h.kind !== 'peg' && h.kind !== 'disc')) return [];
    const far = Math.hypot(h.x, h.y);
    if (far < HOLE + 2100 || far > RING.five - 2100) return [];
    const at = placeOf(board, h);
    const brass = h.kind === 'peg';
    return Array.from({ length: brass ? 5 : 4 }, (_, i) => {
      const angle = i * 2.4 + h.at;
      const radius = (900 + 230 * i) * board.k;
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

export function decorate(draw: Draw<CrokinoleScene>): Draw<CrokinoleScene> {
  const playing = new WeakMap<Container, { key: number; layer: Container }>();
  return Object.assign((layer: Container, scene: CrokinoleScene, ctx: DrawContext) => {
    draw(layer, scene, ctx);
    const key = ctx.motion && !ctx.contrast && ctx.tier !== 'low' ? scene.sliding?.key : undefined;
    const old = playing.get(layer);
    if (old?.key === key) return;
    old?.layer.destroy({ children: true });
    playing.delete(layer);
    if (key !== undefined) playing.set(layer, { key, layer: animate(layer, scene, ctx) });
  }, { keepsPieces: true });
}
