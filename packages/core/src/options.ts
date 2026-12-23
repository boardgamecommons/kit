// Game options: the choices a game lets a table make before it starts (Game.options). The host checks and stores them,
// setup reads them, and admission and the CLI play them in pairs. Everything here is pure, so every host and screen agrees.
import type { ChangedOption, GameOption, OptionValue, OptionValues } from './types.ts';

const MAX_OPTIONS = 8;
const MAX_CHOICES = 8;
/** A range is offered as a list, so it stays short enough to read. */
const MAX_STEPS = 50;
const MAX_LABEL = 32;
const ID = /^[a-z][A-Za-z0-9]{0,31}$/;

const isText = (v: unknown): v is string => typeof v === 'string' && v.trim().length > 0 && v.length <= MAX_LABEL;
const quote = (v: unknown) => {
  const text = JSON.stringify(v) ?? String(v);
  return text.length > 40 ? `${text.slice(0, 40)}…` : text;
};
const list = (words: (string | number)[], last: string) => (words.length < 2 ? String(words[0]) : `${words.slice(0, -1).join(', ')} ${last} ${words.at(-1)}`);

/** Every value an option can take, in the order a screen lists them. */
export function optionChoices(o: GameOption): { value: OptionValue; label: string }[] {
  if (o.kind === 'switch') return [{ value: true, label: 'On' }, { value: false, label: 'Off' }];
  if (o.kind === 'choice') return o.choices;
  const step = o.step ?? 1;
  return Array.from({ length: Math.floor((o.max - o.min) / step) + 1 }, (_, i) => o.min + i * step).map((value) => ({ value, label: String(value) }));
}

/** Whether a table of `seats` may change this option. Where it may not, the game plays the default. */
export const optionAllowed = (o: GameOption, seats: number) => !o.seats || o.seats.includes(seats);

const valid = (o: GameOption, value: unknown) => optionChoices(o).some((c) => c.value === value);

/** The first plain-English problem with a game's declared options, or null when they are sound. */
export function optionsProblem(options: unknown, minSeats: number, maxSeats: number): string | null {
  if (options === undefined || options === null) return null;
  if (!Array.isArray(options)) return 'A game\'s "options" must be a list.';
  if (options.length > MAX_OPTIONS) return `A game may declare at most ${MAX_OPTIONS} options, not ${options.length}.`;
  const seen = new Set<string>();
  for (const o of options) {
    if (!o || typeof o !== 'object' || typeof o.id !== 'string' || !ID.test(o.id)) return `An option needs an "id" of letters and digits that starts with a small letter, not ${quote(o?.id)}.`;
    const where = `The option "${o.id}"`;
    if (seen.has(o.id)) return `${where} is declared twice.`;
    seen.add(o.id);
    if (!isText(o.label)) return `${where} needs a "label" of at most ${MAX_LABEL} characters.`;
    if (o.kind === 'range') {
      const step = o.step ?? 1;
      if (![o.min, o.max, step].every(Number.isSafeInteger) || step < 1 || o.min >= o.max) return `${where} needs whole numbers "min" and "max", with "min" the smaller, and any "step" above zero.`;
      if ((o.max - o.min) % step) return `${where} never reaches its "max" of ${o.max} in steps of ${step}.`;
      if ((o.max - o.min) / step >= MAX_STEPS) return `${where} has more than ${MAX_STEPS} values. Use a larger "step".`;
    } else if (o.kind === 'choice') {
      if (!Array.isArray(o.choices) || o.choices.length < 2 || o.choices.length > MAX_CHOICES) return `${where} needs 2 to ${MAX_CHOICES} "choices".`;
      if (o.choices.some((c: any) => !c || typeof c.value !== 'string' || !ID.test(c.value) || !isText(c.label))) return `${where} needs a "value" and a short "label" for each choice.`;
      if (new Set(o.choices.map((c: any) => c.value)).size !== o.choices.length) return `${where} lists one of its choices twice.`;
    } else if (o.kind !== 'switch') return `${where} has the kind ${quote(o.kind)}, but it must be switch, range or choice.`;
    if (!valid(o, o.default)) return `${where} has the default ${quote(o.default)}, which is not one of its values.`;
    if (o.seats !== undefined && (!Array.isArray(o.seats) || !o.seats.length || o.seats.some((n: unknown) => !Number.isInteger(n) || (n as number) < minSeats || (n as number) > maxSeats)))
      return `${where} lists "seats" outside the game's ${minSeats} to ${maxSeats}.`;
    if (o.seats && new Set(o.seats).size !== o.seats.length) return `${where} lists a number of "seats" twice.`;
  }
  return null;
}

/** Sound options with only the fields the Kit knows, so a host never stores or serves anything else a game put there. */
export const knownOptions = (options: readonly GameOption[]): GameOption[] =>
  options.map((o) => {
    const { id, label, seats } = o;
    const base = { id, label, ...(seats ? { seats: [...seats] } : {}) };
    if (o.kind === 'switch') return { ...base, kind: o.kind, default: o.default };
    if (o.kind === 'choice') return { ...base, kind: o.kind, choices: o.choices.map((c) => ({ value: c.value, label: c.label })), default: o.default };
    return { ...base, kind: o.kind, min: o.min, max: o.max, ...(o.step === undefined ? {} : { step: o.step }), default: o.default };
  });

/** Every option's value at a table of `seats`: what was `given`, and the default for the rest. Refuses anything else by name. */
export function resolveOptions(options: readonly GameOption[], given: unknown, seats: number): { ok: true; values: OptionValues } | { ok: false; error: string } {
  const fail = (error: string) => ({ ok: false as const, error });
  if (given !== undefined && given !== null && (typeof given !== 'object' || Array.isArray(given))) return fail('Options must be sent as names and values.');
  const sent = new Map(Object.entries((given ?? {}) as Record<string, unknown>));
  const unknown = [...sent.keys()].find((id) => !options.some((o) => o.id === id));
  if (unknown !== undefined) return fail(`This game has no option called ${quote(unknown)}.`);
  const values: OptionValues = {};
  for (const o of options) {
    const value = sent.has(o.id) ? sent.get(o.id) : o.default;
    if (!valid(o, value)) {
      const step = o.kind === 'range' && (o.step ?? 1) > 1 ? ` in steps of ${o.step}` : '';
      const allowed = o.kind === 'switch' ? 'true or false' : o.kind === 'range' ? `a whole number from ${o.min} to ${o.max}${step}` : list(o.choices.map((c) => c.value), 'or');
      return fail(`${o.label} (${o.id}) must be ${allowed}, not ${quote(value)}.`);
    }
    if (value !== o.default && !optionAllowed(o, seats)) return fail(`${o.label} (${o.id}) can only be changed with ${list(o.seats!, 'or')} players, not ${seats}.`);
    values[o.id] = value as OptionValue;
  }
  return { ok: true, values };
}

/** What a table changed from the game's defaults, in words. Empty for a game or a table with no options. */
export function changedOptions(options: readonly GameOption[] | null | undefined, values: OptionValues | null | undefined): ChangedOption[] {
  return (options ?? []).flatMap((o) => {
    const value = values && Object.hasOwn(values, o.id) ? values[o.id] : undefined;
    if (value === undefined || value === o.default) return [];
    return [{ id: o.id, label: o.label, value, text: optionChoices(o).find((c) => c.value === value)?.label ?? String(value) }];
  });
}

/** One way to set a table up: how many seats, and every option's value when the game has options. */
export type OptionRun = { seats: number; options?: OptionValues; /** What it changes, in words: "7 seats, Crew Off". */ changes?: string };

/** The values worth playing, default first: all of them, or a range's default and two ends when it has more values than a choice may. */
function worthPlaying(o: GameOption): OptionValue[] {
  const every = optionChoices(o).map((c) => c.value);
  const all = every.length > MAX_CHOICES ? [every[0], every.at(-1)!] : every;
  return [...new Set([o.default, ...all])];
}

/**
 * The setups that put every pair of option values on a table together at least once, since every combination would be too
 * many. The game as it comes is first, twice; then every single value; then the pairs still missing. Each is played at the
 * largest seat count that allows it. `singles` is how many of them it takes to have seen every value.
 */
export function optionRuns(game: { minSeats: number; maxSeats: number; options?: readonly GameOption[] }): { runs: OptionRun[]; singles: number } {
  const { minSeats, maxSeats } = game;
  const options = game.options ?? [];
  if (!options.length) return { runs: [{ seats: maxSeats }, { seats: maxSeats }], singles: 2 };
  const defaults = (): OptionValues => Object.fromEntries(options.map((o) => [o.id, o.default]));
  const runs: OptionRun[] = [{ seats: maxSeats, options: defaults() }, { seats: maxSeats, options: defaults() }];
  const seatsFor = (...of: GameOption[]) => {
    for (let n = maxSeats; n >= minSeats; n--) if (of.every((o) => optionAllowed(o, n))) return n;
    return null;
  };
  const key = (o: GameOption, v: OptionValue, p: GameOption, w: OptionValue) => JSON.stringify([o.id, v, p.id, w]);
  const pairs = new Map<string, { o: GameOption; v: OptionValue; p: GameOption; w: OptionValue; seats: number }>();
  options.forEach((o, i) => {
    for (const p of options.slice(i + 1))
      for (const v of worthPlaying(o))
        for (const w of worthPlaying(p)) {
          const seats = seatsFor(...(v === o.default ? [] : [o]), ...(w === p.default ? [] : [p]));
          if (seats !== null) pairs.set(key(o, v, p, w), { o, v, p, w, seats });
        }
  });
  const keysIn = (values: OptionValues) => options.flatMap((o, i) => options.slice(i + 1).map((p) => key(o, values[o.id], p, values[p.id])));
  const add = (seats: number, values: OptionValues) => {
    const changes = describeOptions(options, values);
    runs.push({ seats, options: values, changes: seats === maxSeats ? changes : `${seats} seats, ${changes}` });
    for (const k of keysIn(values)) pairs.delete(k);
  };
  for (const k of keysIn(defaults())) pairs.delete(k);

  // An option that no seat count here allows keeps its default: `bgc fuzz --seats 5` on a game whose option needs 7.
  const unseen = new Map(options.map((o) => [o, seatsFor(o) === null ? [] : worthPlaying(o).slice(1)]));
  for (let next; (next = options.find((o) => unseen.get(o)!.length)); ) {
    const seats = seatsFor(next)!;
    const values = defaults();
    for (const o of options) if (optionAllowed(o, seats)) values[o.id] = unseen.get(o)!.shift() ?? o.default;
    add(seats, values);
  }
  const singles = runs.length;

  while (pairs.size) {
    const { o, v, p, w, seats } = pairs.values().next().value!;
    const values = { ...defaults(), [o.id]: v, [p.id]: w };
    for (const other of options) {
      if (other === o || other === p || !optionAllowed(other, seats)) continue;
      const missing = (value: OptionValue) => keysIn({ ...values, [other.id]: value }).filter((k) => pairs.has(k)).length;
      values[other.id] = worthPlaying(other).reduce((best, value) => (missing(value) > missing(best) ? value : best));
    }
    add(seats, values);
  }
  return { runs, singles };
}

/** "Board size 13, Passing Off", or an empty string when everything is as the game comes. */
export const describeOptions = (options: readonly GameOption[] | null | undefined, values: OptionValues | null | undefined) =>
  changedOptions(options, values).map((c) => `${c.label} ${c.text}`).join(', ');
