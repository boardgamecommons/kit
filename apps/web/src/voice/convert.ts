// Re-voices 16 kHz speech with MeanVC2: what was said, moment by moment, is spoken again in another voice.
// The sums follow pipeline.py in moonbox-dev/MeanVC2-ONNX (Apache-2.0). `ort` is passed in, so Node can run it too.
import type * as Ort from 'onnxruntime-web/wasm';

type Engine = Pick<typeof Ort, 'Tensor'>;
type Session = Pick<Ort.InferenceSession, 'run'>;
type Cached = { data: Float32Array; dims: readonly number[] };
/** What was said, without the voice. */
export interface Heard { cond: Float32Array<ArrayBuffer>; frames: number; length: number }
const BANDS = 80, STEPS = 3, CHUNK = 12, AHEAD = 4, MEMORY = 120; // it remembers 1.2 s of what it said, so a long note is as quick as a short one

const mel = (hz: number) => 1127 * Math.log(1 + hz / 700);
const bank = (() => {
  const lo = mel(20), gap = (mel(8000) - lo) / (BANDS + 1), out: [number, number][][] = [];
  for (let m = 0; m < BANDS; m++) {
    const l = lo + m * gap, w: [number, number][] = [];
    for (let k = 0; k < 256; k++) { const f = mel(k * 31.25), v = Math.min((f - l) / gap, (l + 2 * gap - f) / gap); if (v > 0) w.push([k, v]); }
    out.push(w);
  }
  return out;
})();

/** In-place radix-2 FFT. */
function fft(re: Float64Array, im: Float64Array) {
  const n = re.length;
  for (let i = 1, j = 0; i < n; i++) { let b = n >> 1; for (; j & b; b >>= 1) j ^= b; j ^= b; if (i < j) { [re[i], re[j]] = [re[j], re[i]]; [im[i], im[j]] = [im[j], im[i]]; } }
  for (let len = 2; len <= n; len <<= 1) {
    const h = len >> 1;
    for (let k = 0; k < h; k++) {
      const a = -2 * Math.PI * k / len, c = Math.cos(a), s = Math.sin(a);
      for (let i = k; i < n; i += len) { const j = i + h, x = re[j] * c - im[j] * s, y = re[j] * s + im[j] * c; re[j] = re[i] - x; im[j] = im[i] - y; re[i] += x; im[i] += y; }
    }
  }
}

/** Kaldi's log mel filterbank: 25 ms frames every 10 ms. */
function fbank(pcm: Float32Array) {
  const n = Math.max(0, 1 + Math.floor((pcm.length - 400) / 160)), out = new Float32Array(n * BANDS);
  const win = Float64Array.from({ length: 400 }, (_, i) => (0.5 - 0.5 * Math.cos(2 * Math.PI * i / 399)) ** 0.85);
  const f = new Float64Array(400), re = new Float64Array(512), im = new Float64Array(512), scale = 32768 * 32768 / 32767;
  for (let t = 0; t < n; t++) {
    let mean = 0;
    for (let i = 0; i < 400; i++) mean += (f[i] = pcm[t * 160 + i] * scale);
    mean /= 400;
    re.fill(0); im.fill(0);
    for (let i = 0; i < 400; i++) re[i] = (f[i] - mean - 0.97 * (f[Math.max(0, i - 1)] - mean)) * win[i];
    fft(re, im);
    for (let m = 0; m < BANDS; m++) { let s = 0; for (const [k, w] of bank[m]) s += w * (re[k] * re[k] + im[k] * im[k]); out[t * BANDS + m] = Math.log(Math.max(s, 1.1920929e-7)); }
  }
  return { data: out, n };
}

/** Turns the vocoder's spectra (640-point, every 160) back into a wave. */
export function istft(re: ArrayLike<number>, im: ArrayLike<number>, T: number) {
  const N = 640, size = (T - 1) * 160 + N, y = new Float64Array(size), env = new Float64Array(size);
  const cos = Float64Array.from({ length: N }, (_, i) => Math.cos(2 * Math.PI * i / N)), win = cos.map((c) => 0.5 - 0.5 * c);
  // 640 = 5 x 128: five short transforms, then joined.
  const a = Array.from({ length: 5 }, () => [new Float64Array(128), new Float64Array(128)]);
  for (let t = 0; t < T; t++) {
    for (let k = 0; k < N; k++) {
      const b = k <= 320 ? k : N - k, x = re[b * T + t], z = b === 0 || b === 320 ? 0 : im[b * T + t];
      a[k % 5][0][(k / 5) | 0] = x; a[k % 5][1][(k / 5) | 0] = k <= 320 ? -z : z; // conjugate, so a forward transform inverts
    }
    for (const [x, z] of a) fft(x, z);
    for (let i = 0; i < N; i++) {
      let s = 0;
      for (let r = 0; r < 5; r++) { const p = r * i % N; s += a[r][0][i & 127] * cos[p] + a[r][1][i & 127] * cos[(p + N - 160) % N]; }
      y[t * 160 + i] += s / N * win[i]; env[t * 160 + i] += win[i] * win[i];
    }
  }
  return Float32Array.from({ length: size - N }, (_, i) => y[i + 320] / env[i + 320]);
}

const tensors = (ort: Engine) => (data: Float32Array | BigInt64Array, dims: readonly number[]): Ort.Tensor =>
  data instanceof BigInt64Array ? new ort.Tensor('int64', data, dims) : new ort.Tensor('float32', data, dims);
const noise = (n: number) => Float32Array.from({ length: n }, () => Math.sqrt(-2 * Math.log(1 - Math.random())) * Math.cos(2 * Math.PI * Math.random()));

/** The newest 8 steps of what the listener remembers. */
function last8({ data, dims }: Cached) {
  const q = dims[2]; if (q === 8) return data.slice();
  const out = new Float32Array(6 * 4 * 8 * 128);
  for (let i = 0; i < 24; i++) out.set(data.subarray((i * q + q - 8) * 128, (i + 1) * q * 128), i * 1024);
  return out;
}

/** The words and their timing, without the voice: 256 numbers every 10 ms. */
export async function listen(ort: Engine, content: Session, pcm: Float32Array): Promise<Heard> {
  const T = tensors(ort);
  // Quiet around the clip lets the last word through the 19-frame window.
  const wide = new Float32Array(pcm.length + 6400); wide.set(pcm, 1600);
  const fb = fbank(wide), parts: Float32Array[] = [];
  let att = T(new Float32Array(6 * 4 * 8 * 128), [6, 4, 8, 128]), cnn = T(new Float32Array(6 * 256 * 8), [6, 1, 256, 8]), at = 8n;
  for (let i = 0; i + 19 <= fb.n; i += 16, at += 4n) {
    const o = await content.run({ features: T(fb.data.slice(i * BANDS, (i + 19) * BANDS), [1, 19, BANDS]), offset: T(BigInt64Array.of(at), []), cache_size: T(BigInt64Array.of(8n), []), att, cnn });
    parts.push((o.bn.data as Float32Array).slice()); att = T(last8(o.att_out as Cached), [6, 4, 8, 128]); cnn = o.cnn_out;
  }
  const t = parts.length * 4, bn = new Float32Array(t * 256); parts.forEach((p, i) => bn.set(p, i * 1024));
  const cond = new Float32Array(t * 4 * 256);
  for (let i = 0; i < t * 4; i++) { const p = i * (t - 1) / (4 * t - 1), a = Math.min(Math.floor(p), t - 2), w = p - a; for (let c = 0; c < 256; c++) cond[i * 256 + c] = (1 - w) * bn[a * 256 + c] + w * bn[(a + 1) * 256 + c]; }
  return { cond, frames: t * 4, length: pcm.length };
}

function recent({ data, dims }: Cached): [Float32Array, number[]] {
  const p = dims[3], keep = Math.min(p, MEMORY), out = new Float32Array(8 * keep * 64);
  for (let i = 0; i < 8; i++) out.set(data.subarray((i * p + p - keep) * 64, (i + 1) * p * 64), i * keep * 64);
  return [out, [4, 1, 2, keep, 64]];
}

/** Speaks what was heard in the voice `spk`. */
export async function speak(ort: Engine, { dit, vocoder }: { dit: Session; vocoder: Session }, { cond, frames, length }: Heard, spk: Float32Array, onShare?: (share: number) => void, start = noise(frames * BANDS)) {
  const T = tensors(ort);
  const mels = new Float32Array(BANDS * frames), voice = T(spk, [1, 256]);
  let k = T(new Float32Array(0), [4, 1, 2, 0, 64]), v = T(new Float32Array(0), [4, 1, 2, 0, 64]);
  for (let s = 0; s < frames; s += CHUNK) {
    const mid = Math.min(s + CHUNK, frames), end = Math.min(mid + AHEAD, frames), n = end - s, x = start.slice(s * BANDS, end * BANDS);
    const c = T(cond.slice(s * 256, end * 256), [1, n, 256]);
    let o!: Ort.InferenceSession.OnnxValueMapType;
    for (let i = 0; i < STEPS; i++) {
      const t = 1 - i / STEPS, r = 1 - (i + 1) / STEPS;
      o = await dit.run({ x: T(x.slice(), [1, n, BANDS]), t: T(Float32Array.of(t), [1]), r: T(Float32Array.of(r), [1]), cond: c, spk: voice, offset: T(BigInt64Array.of(BigInt(s)), []), k_cache: k, v_cache: v });
      const u = o.u.data as Float32Array; for (let j = 0; j < x.length; j++) x[j] -= (t - r) * u[j];
    }
    k = T(...recent(o.k_cache_out as Cached)); v = T(...recent(o.v_cache_out as Cached));
    for (let f = s; f < mid; f++) for (let b = 0; b < BANDS; b++) mels[b * frames + f] = (x[(f - s) * BANDS + b] + 1) / 2;
    onShare?.(mid / frames);
  }
  const o = await vocoder.run({ mel: T(mels, [1, BANDS, frames]) });
  return istft(o.real.data as Float32Array, o.imag.data as Float32Array, frames).slice(1600, 1600 + length);
}
