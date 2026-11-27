// boardfolk rules lock|check: the locked rules.json gate (ADR 0002). schemas/rules.schema.json is the only source of
// the shape; validate() below covers just the JSON Schema keywords that file uses, and refuses any other keyword.
import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { canonicalJson, sha256Hex } from '@boardfolk/core';
import type { Json } from '@boardfolk/core';
import { readManifest } from './bundle.ts';

const schema = JSON.parse(readFileSync(resolve(import.meta.dirname, '../schemas/rules.schema.json'), 'utf8'));
const KEYWORDS = new Set(['$schema', '$id', 'title', 'description', 'type', 'required', 'properties', 'additionalProperties', 'items', 'enum', 'pattern', 'minItems', 'minimum', 'maximum', 'const']);

const isType = (t: string, v: unknown) =>
  t === 'null' ? v === null
  : t === 'array' ? Array.isArray(v)
  : t === 'object' ? typeof v === 'object' && v !== null && !Array.isArray(v)
  : t === 'integer' ? Number.isInteger(v)
  : typeof v === t;

/** Every way `value` breaks `s`, as `rules.json.path must ...` sentences. */
export function validate(s: Record<string, any>, value: any, at = 'rules.json'): string[] {
  for (const k of Object.keys(s)) if (!KEYWORDS.has(k)) throw new Error(`rules.schema.json uses "${k}", which the validator in rules.ts does not support yet.`);
  if ('const' in s && canonicalJson(value) !== canonicalJson(s.const)) return [`${at} must be ${JSON.stringify(s.const)}.`];
  if (s.enum && !s.enum.includes(value)) return [`${at} must be one of ${s.enum.map((e: unknown) => JSON.stringify(e)).join(', ')}.`];
  if (s.type && ![s.type].flat().some((t: string) => isType(t, value))) return [`${at} must be ${[s.type].flat().join(' or ')}.`];
  const errors: string[] = [];
  if (typeof value === 'string' && s.pattern && !new RegExp(s.pattern, 'u').test(value)) errors.push(`${at} must match ${s.pattern}.`);
  if (typeof value === 'number' && s.minimum !== undefined && value < s.minimum) errors.push(`${at} must be at least ${s.minimum}.`);
  if (typeof value === 'number' && s.maximum !== undefined && value > s.maximum) errors.push(`${at} must be at most ${s.maximum}.`);
  if (Array.isArray(value)) {
    if (s.minItems !== undefined && value.length < s.minItems) errors.push(`${at} needs at least ${s.minItems} item(s).`);
    if (s.items) value.forEach((v, i) => errors.push(...validate(s.items, v, `${at}[${i}]`)));
  }
  if (isType('object', value)) {
    for (const k of s.required ?? []) if (!(k in value)) errors.push(`${at} needs "${k}".`);
    for (const [k, v] of Object.entries(value)) {
      if (s.properties?.[k]) errors.push(...validate(s.properties[k], v, `${at}.${k}`));
      else if (s.additionalProperties === false) errors.push(`${at} has "${k}", which the schema does not allow.`);
      else if (typeof s.additionalProperties === 'object') errors.push(...validate(s.additionalProperties, v, `${at}.${k}`));
    }
  }
  return errors;
}

/** The lock covers everything but the lock fields themselves. */
export const digest = (r: any) =>
  sha256Hex(canonicalJson({ schemaVersion: r.schemaVersion, gameId: r.gameId, seats: r.seats, state: r.state, phases: r.phases, actions: r.actions, invariants: r.invariants, decisions: r.decisions } as Json));

export const unresolved = (r: any): any[] => r.decisions.filter((d: any) => typeof d?.resolution !== 'string' || !d.resolution.trim());

/** Shape and cross-reference problems, before any lock question. */
function shapeProblems(r: any, gameId?: string): string[] {
  const errors = validate(schema, r);
  if (errors.length) return errors;
  if (gameId !== undefined && r.gameId !== gameId) errors.push(`rules.json gameId "${r.gameId}" is not the boardfolk.json id "${gameId}".`);
  if (r.seats.min > r.seats.max) errors.push('rules.json seats.min is above seats.max.');
  if (r.status === 'draft' && r.lockedSha256 !== null) errors.push('rules.json lockedSha256 must be null in a draft.');
  const phases = new Set(r.phases.map((p: any) => p.id));
  for (const p of r.phases) for (const t of p.transitions) if (!phases.has(t)) errors.push(`Phase "${p.id}" moves to "${t}", which is not a phase.`);
  for (const a of r.actions) for (const p of a.phases) if (!phases.has(p)) errors.push(`Action "${a.kind}" names phase "${p}", which is not a phase.`);
  for (const d of unresolved(r)) errors.push(`Decision "${d.id}" is still [NEEDS DECISION]: ${d.question} Write the designer's answer in its "resolution".`);
  return errors;
}

/** The template's worked example, locked for a new game id (boardfolk init). */
export const lockedFor = (r: any, gameId: string) => {
  const next = { ...r, gameId };
  return { ...next, status: 'locked', lockedSha256: digest(next) };
};

function read(dir: string) {
  const file = join(resolve(dir), 'rules.json');
  if (!existsSync(file)) throw new Error(`No rules.json in ${dir}.`);
  try {
    return { file, rules: JSON.parse(readFileSync(file, 'utf8')), gameId: readManifest(resolve(dir)).id };
  } catch (e) {
    throw new Error(e instanceof SyntaxError ? `rules.json is not valid JSON: ${e.message}.` : (e as Error).message);
  }
}

const result = (r: any, problems: string[]) => ({
  ok: problems.length === 0,
  locked: r?.status === 'locked' && r?.lockedSha256 === digest(r),
  unresolvedDecisions: Array.isArray(r?.decisions) ? unresolved(r).length : 0,
  lockedSha256: r?.lockedSha256 ?? null,
  problems,
});

export function checkRules(dir: string) {
  const { rules, gameId } = read(dir);
  const problems = shapeProblems(rules, gameId);
  if (problems.length) return result(rules, problems);
  if (rules.status !== 'locked') problems.push(`rules.json is a draft. Settle every decision, then run boardfolk rules lock ${dir}.`);
  else if (rules.lockedSha256 !== digest(rules)) problems.push(`rules.json changed after it was locked. If the designer agreed the change, run boardfolk rules lock ${dir} again.`);
  return result(rules, problems);
}

export function lockRules(dir: string) {
  const { file, rules, gameId } = read(dir);
  const problems = shapeProblems(rules, gameId);
  if (problems.length) return result(rules, problems);
  const locked = lockedFor(rules, gameId);
  writeFileSync(file, `${JSON.stringify(locked, null, 2)}\n`);
  return result(locked, []);
}
