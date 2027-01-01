// Fails when tracked structured facts in the docs drift from source code:
// 1. CLI commands registered in packages/cli/src/main.ts vs AGENTS.md and docs/mvp-interfaces.md
// 2. Published packages and SOURCE_EXPORTS subpaths in scripts/pack-kit.ts vs AGENTS.md and docs/mvp-interfaces.md
// 3. Key numeric CSS tokens in packages/core/src/frame-kit.ts and apps/web/src/app.css vs DESIGN.md
// 4. scripts/check-*.ts entries in package.json scripts.check:static vs AGENTS.md ## Rules
// 5. Optional Game interface hooks in packages/core/src/types.ts vs packages/cli/skills/bgc-engine/SKILL.md
// 6. case '...' route handlers in packages/runtime/src/api.ts vs docs/mvp-interfaces.md ## HTTP API
// Usage: node scripts/check-docs.ts   (npm run check runs it)
import { readFileSync } from 'node:fs';
import { join, resolve } from 'node:path';

const root = resolve(import.meta.dirname, '..');
const read = (rel: string) => readFileSync(join(root, rel), 'utf8');
const problems: string[] = [];

const mustMatch = (text: string, re: RegExp, label: string): RegExpMatchArray | null => {
  const m = text.match(re);
  if (!m) problems.push(`could not parse ${label}`);
  return m;
};

const agentsMd = read('AGENTS.md');
const mvpMd = read('docs/mvp-interfaces.md');
const designMd = read('DESIGN.md');

// 1. CLI commands from packages/cli/src/main.ts
const mainTs = read('packages/cli/src/main.ts');
const cmdBlock = mustMatch(mainTs, /const commands\b[^\n]*=\s*\{([^}]+)\}/, 'commands map in packages/cli/src/main.ts');
const cliCommands = cmdBlock
  ? cmdBlock[1].split(',').map((entry) => entry.trim().split(':')[0].trim()).filter(Boolean)
  : [];

const agentsCliRow = agentsMd.split('\n').find((l) => l.includes('`packages/cli`')) ?? '';
const mvpCliPkgRow = mvpMd.split('\n').find((l) => l.includes('`packages/cli/src/main.ts`')) ?? '';
const mvpCliSection = mvpMd.match(/## CLI\n([\s\S]*?)(?:\n## |$)/)?.[1] ?? '';

for (const cmd of cliCommands) {
  const word = new RegExp(`\\b${cmd}\\b`);
  if (!word.test(agentsCliRow)) problems.push(`AGENTS.md packages/cli row is missing CLI command "${cmd}"`);
  if (!word.test(mvpCliPkgRow)) problems.push(`docs/mvp-interfaces.md packages/cli/src/main.ts row is missing CLI command "${cmd}"`);
  if (!new RegExp(`^\\|\\s*\`${cmd}\\b`, 'm').test(mvpCliSection)) problems.push(`docs/mvp-interfaces.md ## CLI table is missing command "${cmd}"`);
}

// 2. Published packages from scripts/pack-kit.ts
const packKitTs = read('scripts/pack-kit.ts');
const kitBlock = mustMatch(packKitTs, /const KIT\s*=\s*\[([^\]]+)\]/, 'KIT array in scripts/pack-kit.ts');
const publishedKeys = kitBlock ? [...kitBlock[1].matchAll(/'([^']+)'/g)].map((m) => m[1]) : [];
const mvpPackagesSection = mvpMd.match(/## Packages\n([\s\S]*?)(?:\n## |$)/)?.[1] ?? '';

for (const k of publishedKeys) {
  const pkgPath = k === 'shell' ? 'apps/web' : `packages/${k}`;
  const pkgName = (JSON.parse(read(`${pkgPath}/package.json`)) as { name: string }).name;
  const agentsRow = agentsMd.split('\n').find((l) => l.includes(`\`${pkgPath}\``));
  if (!agentsRow) {
    problems.push(`AGENTS.md Layout table is missing published package "${pkgPath}" (${pkgName})`);
  } else if (/not published/i.test(agentsRow)) {
    problems.push(`AGENTS.md marks published package "${pkgPath}" (${pkgName}) as "Not published"`);
  }
  if (!mvpPackagesSection.includes(pkgPath) && !mvpPackagesSection.includes(pkgName)) {
    problems.push(`docs/mvp-interfaces.md ## Packages is missing published package "${pkgPath}" (${pkgName})`);
  }
}

// 2b. SOURCE_EXPORTS subpaths from scripts/pack-kit.ts vs docs/mvp-interfaces.md ## Packages
const sourceExportsBlock = mustMatch(packKitTs, /const SOURCE_EXPORTS\b[\s\S]*?=\s*\{([\s\S]*?)\n\};/, 'SOURCE_EXPORTS in scripts/pack-kit.ts');
let sourceExportSubpaths = 0;
if (sourceExportsBlock) {
  for (const [, k, entries] of sourceExportsBlock[1].matchAll(/(\w+):\s*\{([^}]+)\}/g)) {
    const pkgPath = k === 'shell' ? 'apps/web' : `packages/${k}`;
    const pkgName = (JSON.parse(read(`${pkgPath}/package.json`)) as { name: string }).name;
    const pkgRow = mvpPackagesSection.split('\n').find((l) => l.includes(pkgPath) || l.includes(pkgName)) ?? '';
    for (const [, subpath] of entries.matchAll(/['"](\.\/[^'"]+)['"]\s*:/g)) {
      sourceExportSubpaths++;
      if (!pkgRow.includes(`\`${subpath}\``)) {
        problems.push(`docs/mvp-interfaces.md ## Packages row for ${pkgName} is missing subpath "${subpath}"`);
      }
    }
  }
}

// 3. Key numeric CSS tokens from frame-kit.ts and app.css vs DESIGN.md
const frameKitTs = read('packages/core/src/frame-kit.ts');
const appCss = read('apps/web/src/app.css');

const btnRadius = mustMatch(frameKitTs, /--bgc-btn-radius:\s*([0-9.]+)px/, '--bgc-btn-radius in packages/core/src/frame-kit.ts')?.[1];
const btnWeight = mustMatch(frameKitTs, /--bgc-btn-weight:\s*(\d+)/, '--bgc-btn-weight in packages/core/src/frame-kit.ts')?.[1];
const appleBlock = mustMatch(frameKitTs, /:root\[data-platform="macos"\][^\{]*\{([^}]+)\}/, 'Apple platform block in packages/core/src/frame-kit.ts')?.[1] ?? '';
const appleBlur = mustMatch(appleBlock, /--bgc-chrome-blur:\s*blur\(([0-9.]+)px\)/, 'Apple --bgc-chrome-blur in packages/core/src/frame-kit.ts')?.[1];

const pressedTransform = mustMatch(appCss, /button:active:not\(:disabled\)(?::not\(\[aria-disabled="true"\]\))?,\s*\.btn:active(?::not\(\[aria-disabled="true"\]\))?\s*\{\s*transform:\s*([^;]+);/, 'pressed transform in apps/web/src/app.css')?.[1]?.trim();
const primaryBlock = mustMatch(appCss, /button\.primary,\s*\.btn\.primary\s*\{([^}]+)\}/, 'button.primary block in apps/web/src/app.css')?.[1] ?? '';
const primaryWeight = mustMatch(primaryBlock, /font-weight:\s*(\d+)/, 'button.primary font-weight in apps/web/src/app.css')?.[1];
const inputBlock = mustMatch(appCss, /input:not\(\[type="radio"\]\):not\(\[type="checkbox"\]\),\s*select,\s*textarea\s*\{([^}]+)\}/, 'input block in apps/web/src/app.css')?.[1] ?? '';
const inputBorder = mustMatch(inputBlock, /border:\s*([0-9.]+)px\s+solid\s+var\(--bgc-ink-soft\)/, 'input border width in apps/web/src/app.css')?.[1];
const backdropAlpha = mustMatch(appCss, /:root \{[^}]*--shell-scrim-deep:\s*rgb\(0 0 0 \/ ([0-9.]+)\)/, 'dialog backdrop alpha in apps/web/src/app.css')?.[1];
mustMatch(appCss, /\.ballot-dialog::backdrop\s*\{\s*background:\s*var\(--shell-scrim-deep\)/, 'dialog backdrop token in apps/web/src/app.css');
const backdropPct = backdropAlpha !== undefined ? String(Math.round(Number(backdropAlpha) * 100)) : undefined;

const designSection = (heading: string) => designMd.match(new RegExp(`${heading}[\\s\\S]*?(?=\\n## |$)`))?.[0] ?? '';
const designBullet = (label: string) => designMd.match(new RegExp(`- \\*\\*${label}:\\*\\*[\\s\\S]*?(?=\\n- \\*\\*|\\n## |$)`))?.[0] ?? '';
const pxRe = (n: string) => new RegExp(`\\b${n.replace('.', '\\.')}\\s*px\\b`);

const typographySec = designSection('## 3\\. Typography Rules');
const buttonsBullet = designBullet('Chrome buttons');
const barsBullet = designBullet('Bars and drawers');
const dialogsBullet = designBullet('Dialogs and sheets');
const inputsBullet = designBullet('Inputs');

if (btnWeight && !new RegExp(`\\b${btnWeight}\\b`).test(typographySec))
  problems.push(`DESIGN.md Typography Rules does not match --bgc-btn-weight (${btnWeight})`);
if (primaryWeight && !new RegExp(`\\b${primaryWeight}\\b`).test(typographySec))
  problems.push(`DESIGN.md Typography Rules does not match button.primary font-weight (${primaryWeight})`);
if (btnRadius && !pxRe(btnRadius).test(buttonsBullet))
  problems.push(`DESIGN.md Chrome buttons does not match --bgc-btn-radius (${btnRadius}px)`);
if (pressedTransform && !buttonsBullet.includes(pressedTransform))
  problems.push(`DESIGN.md Chrome buttons does not match pressed transform (${pressedTransform})`);
if (appleBlur && !pxRe(appleBlur).test(barsBullet))
  problems.push(`DESIGN.md Bars and drawers does not match Apple blur (${appleBlur}px)`);
if (backdropPct && !dialogsBullet.includes(`${backdropPct}%`))
  problems.push(`DESIGN.md Dialogs and sheets does not match dialog backdrop (${backdropPct}%)`);
if (inputBorder && !pxRe(inputBorder).test(inputsBullet))
  problems.push(`DESIGN.md Inputs does not match input border (${inputBorder}px)`);

// 4. scripts/check-*.ts entries in package.json scripts.check:static vs AGENTS.md ## Rules
const pkgJson = JSON.parse(read('package.json')) as { scripts: Record<string, string> };
if (!pkgJson.scripts.check.includes('npm run check:static')) problems.push('npm run check must run check:static');
const checkScripts = [...new Set(pkgJson.scripts['check:static']?.match(/scripts\/check-[a-z0-9-]+\.ts/g) ?? [])];
if (!checkScripts.length) problems.push('could not parse scripts/check-*.ts entries in package.json scripts.check:static');
const agentsRulesSection = agentsMd.match(/## Rules\n([\s\S]*?)(?:\n## |$)/)?.[1] ?? '';
for (const script of checkScripts) {
  if (!agentsRulesSection.includes(script)) {
    problems.push(`AGENTS.md ## Rules is missing check script "${script}"`);
  }
}

// 5. Optional Game interface hooks in packages/core/src/types.ts vs packages/cli/skills/bgc-engine/SKILL.md
const typesTs = read('packages/core/src/types.ts');
const engineSkillMd = read('packages/cli/skills/bgc-engine/SKILL.md');
const gameInterfaceBlock = mustMatch(typesTs, /export interface Game\b[^{]*\{([\s\S]*?)\n\}/, 'Game interface in packages/core/src/types.ts');
const optionalGameHooks = gameInterfaceBlock
  ? [...gameInterfaceBlock[1].matchAll(/^\s+([A-Za-z_][A-Za-z0-9_]*)\?\s*[:(]/gm)].map((m) => m[1])
  : [];
if (!optionalGameHooks.length) problems.push('could not parse optional Game hooks in packages/core/src/types.ts');
for (const hook of optionalGameHooks) {
  if (!new RegExp(`\\b${hook}\\b`).test(engineSkillMd)) {
    problems.push(`packages/cli/skills/bgc-engine/SKILL.md is missing optional Game hook "${hook}"`);
  }
}

// 6. case '...' route handlers in packages/runtime/src/api.ts vs docs/mvp-interfaces.md ## HTTP API
const apiTs = read('packages/runtime/src/api.ts');
const routeSwitchBlock = mustMatch(apiTs, /switch\s*\(route\)\s*\{([\s\S]*?)\n\s*default:/, 'route switch in packages/runtime/src/api.ts');
const apiRoutes = routeSwitchBlock
  ? [...routeSwitchBlock[1].matchAll(/case\s+'(GET|POST|PUT|PATCH|DELETE)\s+([^']+)':/g)].map((m) => ({ method: m[1], path: m[2] }))
  : [];
if (!apiRoutes.length) problems.push('could not parse HTTP route cases in packages/runtime/src/api.ts');
const mvpHttpSection = mvpMd.match(/## HTTP API[^\n]*\n([\s\S]*?)(?:\n## |$)/)?.[1] ?? '';
const escapeRe = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
for (const { method, path } of apiRoutes) {
  const pathPattern = path
    .split('/')
    .map((seg) => (seg.startsWith(':') ? ':[\\w-]+' : escapeRe(seg)))
    .join('/');
  const routeRe = new RegExp(`\\b${method}\\s+/api/v1/${pathPattern}(?=[\\s\`?]|$)`);
  if (!routeRe.test(mvpHttpSection)) {
    problems.push(`docs/mvp-interfaces.md ## HTTP API is missing route "${method} /api/v1/${path}"`);
  }
}

if (problems.length) {
  console.error(`Doc drift detected (${problems.length} problem${problems.length === 1 ? '' : 's'}):\n${problems.map((p) => `- ${p}`).join('\n')}`);
  process.exit(1);
}
console.log(
  `docs ok: ${cliCommands.length} CLI commands, ${publishedKeys.length} published packages, ${sourceExportSubpaths} source export subpaths, ${checkScripts.length} check scripts, ${optionalGameHooks.length} optional Game hooks, ${apiRoutes.length} HTTP routes, and 6 CSS tokens match docs`,
);
