// Adaptive Quality (ADR 0005 (c)): pick a tier from the GPU, then step down when frames run slow.
export type Tier = 'ultra' | 'standard' | 'low' | 'compatibility';
export const TIERS: Tier[] = ['ultra', 'standard', 'low', 'compatibility'];

/** Highest device-pixel ratio each GPU tier draws at. */
export const DPR: Record<Exclude<Tier, 'compatibility'>, number> = { ultra: 2, standard: 1.5, low: 1 };

const SOFTWARE = /swiftshader|llvmpipe|softpipe|basic render|software/i;

/** No WebGL, or software WebGL, means the Compatibility renderer: PixiJS would run at a few frames a second. */
export function detectTier(): Tier {
  const canvas = document.createElement('canvas');
  const gl = (canvas.getContext('webgl2') ?? canvas.getContext('webgl')) as WebGLRenderingContext | null;
  if (!gl) return 'compatibility';
  const info = gl.getExtension('WEBGL_debug_renderer_info');
  const renderer = String(gl.getParameter(info ? info.UNMASKED_RENDERER_WEBGL : gl.RENDERER));
  gl.getExtension('WEBGL_lose_context')?.loseContext();
  return SOFTWARE.test(renderer) ? 'compatibility' : 'ultra';
}

// A 60 Hz display shows a frame that met its 16.6 ms budget as a 16.7 ms interval, so allow 1 ms of vsync jitter.
const JITTER = 1;

/** The tier a median frame interval calls for: to 16.6 ms Ultra, to 24 Standard, to 40 Low, then Compatibility. */
export const tierFor = (medianMs: number): Tier => {
  const ms = medianMs - JITTER;
  return ms <= 16.6 ? 'ultra' : ms <= 24 ? 'standard' : ms <= 40 ? 'low' : 'compatibility';
};

/** Collects frame times and reports a lower tier once 90 frames, after 30 warm-up frames, say so. Never steps up. */
export function frameWatch(current: Tier, onSlower: (t: Tier) => void): (deltaMs: number) => void {
  const times: number[] = [];
  let seen = 0;
  return (ms) => {
    if (++seen <= 30) return;
    times.push(ms);
    if (times.length < 90) return;
    const median = [...times].sort((a, b) => a - b)[45];
    times.length = 0;
    const t = tierFor(median);
    if (TIERS.indexOf(t) > TIERS.indexOf(current)) onSlower(t);
  };
}
