// Fetches the character voices' files (66 MB), which are too big for the npm package, for a site to serve under /voice/,
// and puts the figures' screams beside them.
// Usage: node voice-files.mjs <folder>   A file that is there and right is left alone. Each is checked before it is kept.
import { createHash } from 'node:crypto';
import { cpSync, mkdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';

const files = JSON.parse(readFileSync(new URL('./src/voice/files.json', import.meta.url), 'utf8'));
const sha = (data) => createHash('sha256').update(data).digest('hex');

/** @param {string} dir */
export async function getVoiceFiles(dir) {
  mkdirSync(dir, { recursive: true });
  cpSync(new URL('./dist/voice/screams/', import.meta.url), join(dir, 'screams'), { recursive: true });
  for (const [name, { from, sha256 }] of Object.entries(files)) {
    const path = join(dir, name);
    try {
      if (sha(readFileSync(path)) === sha256) continue;
    } catch (e) {
      if (e.code !== 'ENOENT') throw e;
    }
    const res = await fetch(from);
    if (!res.ok) throw new Error(`${name}: ${from} answered ${res.status}.`);
    const data = new Uint8Array(await res.arrayBuffer());
    if (sha(data) !== sha256) throw new Error(`${name} is not the file it should be, so it was not kept.`);
    writeFileSync(`${path}.part`, data);
    renameSync(`${path}.part`, path);
  }
}

if (import.meta.main) {
  if (!process.argv[2]) throw new Error('Usage: node voice-files.mjs <folder>');
  await getVoiceFiles(resolve(process.argv[2]));
}
