import { relative, resolve, sep } from 'node:path';
import { readFileSync } from 'node:fs';

export const timings: Record<string, number | Record<string, number>> = JSON.parse(readFileSync(new URL('./test-seconds.json', import.meta.url), 'utf8'));

// Direct node --test runs register every case. A shard can own several parts of the same file.
export function selectPart(filename: string) {
  if (!process.env.BGC_TEST_PARTS) return () => true;
  const file = relative(resolve(import.meta.dirname, '..'), filename).split(sep).join('/');
  const selected: string[] | undefined = JSON.parse(process.env.BGC_TEST_PARTS)[file];
  const parts = timings[file];
  return (name: string) => {
    if (!selected || typeof parts !== 'object' || !Object.hasOwn(parts, name)) throw new Error(`Missing timing for ${file} / ${name}`);
    return selected.includes(name);
  };
}

// Seconds from check run 51866687911, rounded by file, with estimates for newly split groups. New and very short files start at one second.
export function shard(files: string[], arg: string) {
  const match = /^--shard=([1-9]\d*)\/([1-9]\d*)$/.exec(arg);
  if (!match || +match[1] > +match[2] || +match[2] > files.length) throw new Error(`Invalid shard: ${arg}`);
  const bins = Array.from({ length: +match[2] }, () => ({ seconds: 0, parts: {} as Record<string, string[]> }));
  const work = files.flatMap((file) => {
    const time = timings[file] ?? 1;
    return Object.entries(typeof time === 'number' ? { '': time } : time).map(([name, seconds]) => ({ file, name, seconds }));
  });
  for (const { file, name, seconds } of work.sort((a, b) => b.seconds - a.seconds)) {
    // Prefer a different runner for each part, even when the total loads are nearly equal.
    const fresh = bins.filter((b) => !b.parts[file]);
    const bin = (fresh.length ? fresh : bins).reduce((a, b) => a.seconds <= b.seconds ? a : b);
    (bin.parts[file] ??= []).push(name);
    bin.seconds += seconds;
  }
  return bins[+match[1] - 1];
}
