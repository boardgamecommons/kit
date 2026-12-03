import { useId, useRef, useState, type FormEvent } from 'react';
import type { Frame } from '@boardgamecommons/core';
import { api } from './store.ts';

export function SharedBallot({ tableId, frame, seats }: {
  tableId: string;
  frame: Frame;
  seats: { id?: string; nickname: string; token: string }[];
}) {
  const ballot = frame.tableBallot!;
  const due = frame.activeSeats.filter(id => !frame.bots.includes(id));
  const enrolled = seats.filter(seat => seat.id && due.includes(seat.id));
  const complete = due.length > 0 && enrolled.length === due.length;
  const dialog = useRef<HTMLDialogElement>(null);
  const trigger = useRef<HTMLButtonElement>(null);
  const heading = useId();
  const [choices, setChoices] = useState<Record<string, number>>({});
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');

  const allSame = (choice: number) => complete && enrolled.every(seat => choices[seat.id!] === choice);
  const ready = complete && !busy && enrolled.every(seat => choices[seat.id!] !== undefined);

  const submit = async (event: FormEvent) => {
    event.preventDefault();
    if (!ready) return;
    setBusy(true);
    setError('');
    const reply = await api('POST', `/tables/${tableId}/ballot`, {
      key: ballot.key, votes: enrolled.map(seat => ({ token: seat.token, choice: choices[seat.id!] })),
    });
    setBusy(false);
    if (reply.error) setError(reply.error);
    else dialog.current?.close();
  };

  return <>
    <button ref={trigger} type="button" className="primary" onClick={() => { dialog.current?.showModal(); window.dispatchEvent(new Event('bgc:panel')); }}>{ballot.title}</button>
    <dialog ref={dialog} className="card ballot-dialog" aria-labelledby={heading}
      onClose={() => { setChoices({}); setError(''); window.dispatchEvent(new Event('bgc:panel')); trigger.current?.focus(); }}>
      <div className="ballot-head">
        <h2 id={heading}>{ballot.title}</h2>
        <button type="button" className="quiet ballot-close" disabled={busy} onClick={() => dialog.current?.close()}>Close</button>
      </div>
      <p className="ballot-intro">{complete ? 'Record the physical choices together, then reveal the result.' : 'Enrol every player who still needs to vote on this device, or let them vote from their own seats.'}</p>
      <form className="form ballot-form" onSubmit={submit}>
        {complete && <>
          <div className="ballot-bulk" role="group" aria-label="Quick fill all seats">
            {ballot.choices.map(({ label }, choice) => (
              <button
                key={choice}
                type="button"
                className="secondary ballot-bulk-btn"
                aria-pressed={allSame(choice)}
                disabled={busy}
                onClick={() => setChoices(Object.fromEntries(enrolled.map(seat => [seat.id!, choice])))}
              >
                All {label}
              </button>
            ))}
          </div>
          <div className="ballot-seats">
            {enrolled.map(seat => (
              <fieldset key={seat.id} className="ballot-seat" disabled={busy}>
                <legend>{seat.nickname}</legend>
                <div className="ballot-choices">
                  {ballot.choices.map(({ label }, choice) => (
                    <label key={choice} className="ballot-option" data-checked={choices[seat.id!] === choice || undefined}>
                      <input type="radio" required name={seat.id} checked={choices[seat.id!] === choice}
                        onChange={() => setChoices(previous => ({ ...previous, [seat.id!]: choice }))} />
                      <span>{label}</span>
                    </label>
                  ))}
                </div>
              </fieldset>
            ))}
          </div>
          <div className="ballot-actions">
            <button type="submit" className="primary" aria-busy={busy || undefined} disabled={!ready}>
              {busy ? 'Tallying…' : 'Flip & tally'}
            </button>
          </div>
        </>}
        {error && <p className="msg" role="alert">{error}</p>}
      </form>
    </dialog>
  </>;
}
