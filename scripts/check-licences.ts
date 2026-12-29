import { readFileSync } from 'node:fs';
import { matchesGlob } from 'node:path';
import exemptions from './licence-exemptions.json' with { type: 'json' };

const allowed = new Set(['MIT', 'ISC', 'Apache-2.0', 'BSD-3-Clause', '0BSD', 'CC0-1.0', 'Unlicense']);
type Package = { link?: boolean; resolved?: string; license?: string; dev?: boolean; optional?: boolean; dependencies?: Record<string, string>; optionalDependencies?: Record<string, string> };

export function audit(packages: Record<string, Package>) {
  const errors: string[] = [];
  const tooling: string[] = [];
  const workspaces = Object.entries(packages).filter(([path]) => !path.includes('node_modules/'));
  for (const [path, pkg] of Object.entries(packages)) {
    if (!path.includes('node_modules/')) continue;
    const name = path.split('node_modules/').at(-1)!;
    if (pkg.link && name.startsWith('@boardgamecommons/') && workspaces.some(([p]) => p === pkg.resolved)) continue;
    const licence = pkg.license;
    if (licence && allowed.has(licence)) continue;
    const direct = workspaces.some(([, p]) => p.dependencies?.[name] || p.optionalDependencies?.[name]);
    const parents = Object.entries(packages).filter(([, p]) => p.dependencies?.[name] || p.optionalDependencies?.[name]);
    const native = pkg.optional && parents.length && parents.every(([parent]) =>
      parent === 'node_modules/sharp' ||
      parent === 'node_modules/' + name.replace('sharp-libvips-', 'sharp-') || /^node_modules\/@img\/sharp-(freebsd|webcontainers)-wasm32$/.test(parent));
    const exemption = Object.entries(exemptions).find(([pattern, rule]) =>
      matchesGlob(name, pattern) && rule.license === licence && !direct &&
      (rule.scope === 'dev' ? pkg.dev : native));
    const label = `${path} (${licence ?? 'undeclared'})`;
    if (exemption) tooling.push(`${label} — ${exemption[1].reason}`);
    else errors.push(label);
  }
  return { errors, tooling };
}

if (import.meta.main) {
  const lock = JSON.parse(readFileSync(new URL('../package-lock.json', import.meta.url), 'utf8'));
  const { errors, tooling } = audit(lock.packages);
  for (const message of tooling) console.log('Tooling exemption:', message);
  for (const message of errors) console.error('Disallowed dependency licence:', message);
  if (errors.length) process.exitCode = 1;
}
