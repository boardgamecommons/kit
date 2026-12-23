// Game options on the shell's screens: the closed fold where a table is set up, and the line that says what a table changed.
import { changedOptions, optionAllowed, optionChoices, type ChangedOption, type GameOption, type OptionValue, type OptionValues } from '@boardgamecommons/core';

/** "Board size 13 · Passing Off", or an empty string at a table that plays the game as it comes. */
export const optionsText = (changed: readonly ChangedOption[] | null | undefined) => (changed ?? []).map((c) => `${c.label} ${c.text}`).join(' · ');

export function ChangedOptions({ changed }: { changed: readonly ChangedOption[] | null | undefined }) {
  const text = optionsText(changed);
  return text ? <p className="table-options" data-testid="table-options">{text}</p> : null;
}

/** The choices to send for a table of `seats`: only what differs, and only what that many players may change. */
export function optionsToSend(options: readonly GameOption[], values: OptionValues, seats: number): OptionValues | undefined {
  const changed = changedOptions(options.filter((o) => optionAllowed(o, seats)), values);
  return changed.length ? Object.fromEntries(changed.map((c) => [c.id, c.value])) : undefined;
}

export function OptionsFold({ options, values, seats, onChange }: {
  options: readonly GameOption[];
  values: OptionValues;
  seats: number;
  onChange(id: string, value: OptionValue): void;
}) {
  const shown = options.filter((o) => optionAllowed(o, seats));
  if (!shown.length) return null;
  const changed = optionsText(changedOptions(shown, values));
  return (
    <details className="options-fold" data-testid="options">
      <summary>Options{changed && <span className="options-changed" data-testid="options-changed">{changed}</span>}</summary>
      <div className="options-list">
        {shown.map((o) => {
          const choices = optionChoices(o);
          return (
            <div key={o.id} className="options-row">
              <label htmlFor={`option-${o.id}`}>{o.label}</label>
              <select
                id={`option-${o.id}`}
                data-testid={`option-${o.id}`}
                value={String(Object.hasOwn(values, o.id) ? values[o.id] : o.default)}
                onChange={(e) => onChange(o.id, choices.find((c) => String(c.value) === e.target.value)!.value)}
              >
                {choices.map((c) => <option key={String(c.value)} value={String(c.value)}>{c.label}</option>)}
              </select>
            </div>
          );
        })}
      </div>
    </details>
  );
}
