// A card leaning in the air: how far it may lean, and where its corners then are on the screen. Arithmetic only, so node can test it.

/** The furthest a card leans either way, in degrees. Beyond this its index is hard to read. Turning right over is not a lean. */
export const LEAN = 18;
export const capped = (deg: number): number => Math.max(-LEAN, Math.min(LEAN, deg));

/** How much of what one card feels its neighbour does, `d` cards along the fan. */
export const beside = (d: number): number => Math.exp((-d * d) / 1.6);

const rad = Math.PI / 180;

/** Where a point of a card, from its middle, is on the screen: turned `y` degrees about its upright, then `x` about its width, and seen from `eye` away. */
export function seen(px: number, py: number, x: number, y: number, eye: number): [number, number] {
  const [across, back] = [px * Math.cos(y * rad), -px * Math.sin(y * rad)];
  const [down, near] = [py * Math.cos(x * rad) - back * Math.sin(x * rad), py * Math.sin(x * rad) + back * Math.cos(x * rad)];
  const k = eye / (eye - near);
  return [across * k, down * k];
}

/** From how far off a card of this height is seen. */
export const eyeFor = (h: number): number => h * 5;

export type Corners = [number, number, number, number, number, number, number, number];
/** The corners of a leaning card about its middle, clockwise from the top left. */
export function corners(w: number, h: number, x: number, y: number): Corners {
  const [a, b, eye] = [w / 2, h / 2, eyeFor(h)];
  return [...seen(-a, -b, x, y, eye), ...seen(a, -b, x, y, eye), ...seen(a, b, x, y, eye), ...seen(-a, b, x, y, eye)];
}
