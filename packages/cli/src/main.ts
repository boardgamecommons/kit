#!/usr/bin/env node
// boardfolk: the creator CLI. Commands: push (more in later commits).
import { parseArgs } from 'node:util';
import { bundleGame } from './bundle.ts';

const [command, ...rest] = process.argv.slice(2);
const { values, positionals } = parseArgs({
  args: rest,
  allowPositionals: true,
  options: { json: { type: 'boolean' }, registry: { type: 'string' } },
});

const out = (value: object, text: string) => console.log(values.json ? JSON.stringify(value) : text);
const fail = (message: string): never => {
  console.error(message);
  process.exit(1);
};

async function push() {
  const dir = positionals[0] ?? fail('Usage: boardfolk push <game folder> [--registry <url>]');
  const registry = values.registry ?? process.env.BOARDFOLK_REGISTRY_URL ?? fail('Give --registry <url> or set BOARDFOLK_REGISTRY_URL.');
  const { manifest, files } = await bundleGame(dir);
  const body = { manifest, files: Object.fromEntries(Object.entries(files).map(([p, b]) => [p, Buffer.from(b).toString('base64')])) };
  const res = await fetch(`${registry}/api/v1/publish`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) });
  const reply = await res.json().catch(() => ({ error: `The registry answered ${res.status}.` }));
  if (!res.ok) fail(reply.error ?? `Push failed with ${res.status}.`);
  out(reply, `Published ${reply.versionId}\nShare this private link with your testers: ${reply.link}`);
}

const commands: Record<string, () => Promise<void>> = { push };
const run = commands[command] ?? (() => fail(`Usage: boardfolk <${Object.keys(commands).join('|')}> ...`));
await run().catch((e: Error) => fail(e.message));
