// A player signed in to a platform with accounts (ADR 0009). The shell knows a name and how to ask for a seat, and nothing else about the account.
import { createContext, useContext, useState, type ReactNode, type Ref } from 'react';
import { lastNickname } from './store.ts';

export type ShellAccount = {
  name: string;
  /** This browser's own token for the seat the player already has at a table. Null when they have none there. Throws when nobody could say. */
  openSeat(tableId: string): Promise<{ token: string; nickname: string; gameName?: string | null } | null>;
};

/** `checking` while the host page finds out who is signed in: an arriving player waits for it before they are asked to sit down. */
export const AccountContext = createContext<ShellAccount | 'checking' | null>(null);

export function useAccount(): ShellAccount | null {
  const account = useContext(AccountContext);
  return account === 'checking' ? null : account;
}

export type Seating = {
  /** The name to sit down with, when the account gives it. Null when a field asks. */
  name: string | null;
  /** The seat stays out of the player's account. */
  guest: boolean;
  /** Who is sitting down, or the field that asks. */
  field: (label: string, input: { ref?: Ref<HTMLInputElement>; value?: string; onChange?(v: string): void }) => ReactNode;
  playAsGuest(): void;
  /** The way to the other choice. Null without an account. */
  other: ReactNode;
};

/** Sitting down with the account, or as a guest. Both take the same taps. */
export function useSeating(): Seating {
  const account = useAccount();
  const [asGuest, setAsGuest] = useState(false);
  const playing = account !== null && !asGuest;
  return {
    name: playing ? account.name : null,
    guest: account !== null && asGuest,
    playAsGuest: () => setAsGuest(true),
    field: (label, { ref, value, onChange }) => playing ? (
      <p className="playing-as" data-testid="playing-as">Playing as <strong>{account.name}</strong></p>
    ) : (
      <>
        <label htmlFor="nickname">{label}</label>
        <input
          ref={ref} id="nickname" name="nickname" autoComplete="nickname" enterKeyHint="go" maxLength={40} required
          {...(onChange ? { value, onChange: (e) => onChange(e.target.value) } : { defaultValue: account ? '' : lastNickname() })}
        />
      </>
    ),
    other: account && (
      <button type="button" className="quiet" data-testid="play-as-other" onClick={() => setAsGuest((was) => !was)}>
        {asGuest ? `Play as ${account.name}` : 'Play as guest'}
      </button>
    ),
  };
}
