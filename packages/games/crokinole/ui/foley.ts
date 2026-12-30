import { Howler } from 'howler';
import { motionSpeed } from '@boardgamecommons/presentation';
import type { Hit } from '../src/physics.ts';
import { placeOf, type CrokinoleScene } from './model.ts';

// Share the Kit's output so changing Sound silences even a ringing peg.
function output(pan: number, level: number) {
  const a = Howler.ctx;
  if (!a || a.state !== 'running' || !Howler.masterGain.gain.value) return;
  const gain = a.createGain();
  gain.gain.value = level;
  if (a.createStereoPanner) {
    const stereo = a.createStereoPanner();
    stereo.pan.value = Math.max(-1, Math.min(1, pan));
    gain.connect(stereo).connect(Howler.masterGain);
  } else gain.connect(Howler.masterGain);
  return gain;
}

export function strike(h: Hit, scene: CrokinoleScene, hard: number) {
  const { board } = scene;
  const gain = output((placeOf(board, h).x - board.x) / (15000 * board.k), 0.095 * hard);
  if (!gain) return;
  const a = Howler.ctx;
  const pitch = (0.97 + Math.random() * 0.06) * (0.94 + hard * 0.06);
  function mode(hz: number, decay: number, volume: number, lag = 0) {
    const t = a.currentTime + lag;
    const tone = a.createOscillator(), envelope = a.createGain();
    tone.frequency.value = hz * pitch;
    envelope.gain.setValueAtTime(volume, t);
    envelope.gain.exponentialRampToValueAtTime(0.0001, t + decay);
    tone.connect(envelope).connect(gain!);
    tone.start(t);
    tone.stop(t + decay);
  }
  switch (h.kind) {
    case 'peg': mode(3220, 0.26, 0.72); mode(5170, 0.12, 0.28); break;
    case 'disc': mode(840, 0.09, 0.9); mode(2710, 0.053, 0.72); break;
    case 'ditch': mode(124, 0.19, 1); mode(385, 0.08, 0.65); break;
    case 'hole': mode(710, 0.065, 0.6); mode(172, 0.25, 1.3, 0.078); mode(461, 0.11, 0.55, 0.104);
  }
}

export function glide(scene: CrokinoleScene) {
  const { board } = scene;
  const track = scene.items.find(i => i.track?.at[0][0] === 0)?.track;
  if (!track || track.at.length < 2) return;
  const [, x, y] = track.at[0], [ms, dx, dy] = track.at[1];
  const speed = Math.hypot(dx - x, dy - y) / (board.k * Math.max(1, ms));
  const gain = output((x - board.x) / (15000 * board.k), Math.min(0.045, speed / 1400));
  if (!gain) return;
  const a = Howler.ctx;
  const seconds = Math.min(1.5, track.at.at(-1)![0] / (1000 * motionSpeed()));
  const source = a.createBufferSource();
  source.buffer = a.createBuffer(1, Math.ceil(a.sampleRate * 0.12), a.sampleRate);
  const data = source.buffer.getChannelData(0);
  let last = 0;
  for (let i = 0; i < data.length; i++) data[i] = last += (Math.random() * 2 - 1 - last) * 0.16;
  source.loop = true;
  source.connect(gain);
  const t = a.currentTime;
  gain.gain.setValueAtTime(gain.gain.value, t);
  gain.gain.linearRampToValueAtTime(0, t + seconds);
  source.start(t);
  source.stop(t + seconds);
  return () => source.stop();
}
