// Turns a changed voice (mono, 16 kHz) into a file to send: Ogg Opus, about 3 KB a second, where the browser can make it, else WAV, 32 KB a
// second. Firefox on Android has no AudioEncoder. MediaRecorder could do it everywhere, but only as slowly as the note takes to play.
import { VOICE_RATE } from './changer.ts';

const FRAME_MS = 20;
const PER_FRAME = 48 * FRAME_MS; // Ogg counts Opus at 48 kHz, whatever went in

export function wavFile(pcm: Float32Array): Blob {
  const out = new DataView(new ArrayBuffer(44 + pcm.length * 2));
  const text = (at: number, s: string) => { for (let i = 0; i < s.length; i++) out.setUint8(at + i, s.charCodeAt(i)); };
  text(0, 'RIFF');
  out.setUint32(4, 36 + pcm.length * 2, true);
  text(8, 'WAVEfmt ');
  out.setUint32(16, 16, true);
  out.setUint16(20, 1, true); // plain samples
  out.setUint16(22, 1, true); // one channel
  out.setUint32(24, VOICE_RATE, true);
  out.setUint32(28, VOICE_RATE * 2, true);
  out.setUint16(32, 2, true);
  out.setUint16(34, 16, true);
  text(36, 'data');
  out.setUint32(40, pcm.length * 2, true);
  for (let i = 0; i < pcm.length; i++) out.setInt16(44 + i * 2, Math.round(Math.max(-1, Math.min(1, pcm[i])) * 32767), true);
  return new Blob([out.buffer], { type: 'audio/wav' });
}

const CRC = Uint32Array.from({ length: 256 }, (_, i) => {
  let r = i << 24;
  for (let k = 0; k < 8; k++) r = r & 0x80000000 ? (r << 1) ^ 0x04c11db7 : r << 1;
  return r >>> 0;
});

/** One Ogg page holding whole packets. `flag`: 2 starts the stream, 4 ends it. */
function page(packets: Uint8Array[], granule: number, seq: number, flag = 0): Uint8Array<ArrayBuffer> {
  // A packet is cut into runs of 255 bytes, and a shorter run (even an empty one) ends it.
  const laces = packets.flatMap((p) => [...Array<number>(Math.floor(p.length / 255)).fill(255), p.length % 255]);
  const out = new Uint8Array(27 + laces.length + packets.reduce((n, p) => n + p.length, 0));
  const view = new DataView(out.buffer);
  out.set([0x4f, 0x67, 0x67, 0x53, 0, flag]); // "OggS"
  view.setBigInt64(6, BigInt(granule), true);
  view.setUint32(14, 1, true); // the stream's number: there is only one
  view.setUint32(18, seq, true);
  out[26] = laces.length;
  out.set(laces, 27);
  let at = 27 + laces.length;
  for (const p of packets) {
    out.set(p, at);
    at += p.length;
  }
  let crc = 0;
  for (const b of out) crc = ((crc << 8) ^ CRC[((crc >>> 24) ^ b) & 255]) >>> 0;
  view.setUint32(22, crc, true);
  return out;
}

/** `samples` is the sound's true length at 48 kHz, so a player drops the padding in the last packet. */
export function oggFile(packets: Uint8Array[], samples: number, preSkip: number): Blob {
  const text = new TextEncoder();
  const head = new Uint8Array(19);
  head.set(text.encode('OpusHead'));
  const view = new DataView(head.buffer);
  head[8] = 1; // version
  head[9] = 1; // one channel
  view.setUint16(10, preSkip, true);
  view.setUint32(12, VOICE_RATE, true);
  const tags = new Uint8Array(16); // "OpusTags", then an empty maker's name and no comments
  tags.set(text.encode('OpusTags'));
  const pages = [page([head], 0, 0, 2), page([tags], 0, 1)];
  const A_SECOND = 1000 / FRAME_MS;
  for (let i = 0; i < packets.length; i += A_SECOND) {
    const last = i + A_SECOND >= packets.length;
    pages.push(page(packets.slice(i, i + A_SECOND), last ? preSkip + samples : (i + A_SECOND) * PER_FRAME, pages.length, last ? 4 : 0));
  }
  return new Blob(pages, { type: 'audio/ogg' });
}

async function opus(pcm: Float32Array<ArrayBuffer>): Promise<Blob | null> {
  if (typeof AudioEncoder === 'undefined') return null;
  const config: AudioEncoderConfig = { codec: 'opus', sampleRate: VOICE_RATE, numberOfChannels: 1, bitrate: 24_000 };
  if (!(await AudioEncoder.isConfigSupported(config)).supported) return null;
  const packets: Uint8Array[] = [];
  let preSkip = 312, failed: unknown = null;
  const encoder = new AudioEncoder({
    output(chunk, meta) {
      const head = meta?.decoderConfig?.description;
      if (head) {
        const b = ArrayBuffer.isView(head) ? new DataView(head.buffer, head.byteOffset, head.byteLength) : new DataView(head);
        if (b.byteLength >= 12) preSkip = b.getUint16(10, true);
      }
      const data = new Uint8Array(chunk.byteLength);
      chunk.copyTo(data);
      packets.push(data);
    },
    error: (e) => (failed = e),
  });
  encoder.configure(config);
  // Whole frames, with room at the end for what the encoder holds back.
  const step = VOICE_RATE * FRAME_MS / 1000;
  const whole = new Float32Array((Math.ceil(pcm.length / step) + 2) * step);
  whole.set(pcm);
  const sound = new AudioData({ format: 'f32-planar', sampleRate: VOICE_RATE, numberOfFrames: whole.length, numberOfChannels: 1, timestamp: 0, data: whole });
  encoder.encode(sound);
  sound.close();
  await encoder.flush();
  encoder.close();
  if (failed || !packets.length) return null;
  return oggFile(packets, pcm.length * 48_000 / VOICE_RATE, preSkip);
}

export const noteFile = async (pcm: Float32Array<ArrayBuffer>): Promise<Blob> => (await opus(pcm).catch(() => null)) ?? wavFile(pcm);
