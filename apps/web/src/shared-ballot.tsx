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
  const heading = useId();
  const [choices, setChoices] = useState<Record<string, number>>({});
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');

  const submit = async (event: FormEvent) => {
    event.preventDefault();
    if (!complete || busy || enrolled.some(seat => choices[seat.id!] === undefined)) return;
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
    <button type="button" onClick={() => dialog.current?.showModal()}>{ballot.title}</button>
    <dialog ref={dialog} className="card ballot-dialog" aria-labelledby={heading}
      onClose={() => { setChoices({}); setError(''); }}>
      <h2 id={heading}>{ballot.title}</h2>
      <p>{complete ? 'Record the physical choices together, then reveal the result.' : 'Enroll every delegate who still needs to vote on this device, or let them vote from their own seats.'}</p>
      <form className="form" onSubmit={submit}>
        {complete && <>
          <div className="ballot-choices">
            {ballot.choices.map(({ label }, choice) => (
              <button key={choice} type="button" disabled={busy}
                onClick={() => setChoices(Object.fromEntries(enrolled.map(seat => [seat.id!, choice])))}>
                All {label}
              </button>
            ))}
          </div>
          {enrolled.map(seat => (
            <fieldset key={seat.id} disabled={busy}>
              <legend>{seat.nickname}</legend>
              <div className="ballot-choices">
                {ballot.choices.map(({ label }, choice) => (
                  <label key={choice}>
                    <input type="radio" required name={seat.id} checked={choices[seat.id!] === choice}
                      onChange={() => setChoices(previous => ({ ...previous, [seat.id!]: choice }))} />
                    {label}
                  </label>
                ))}
              </div>
            </fieldset>
          ))}
          <button className="primary" disabled={busy || enrolled.some(seat => choices[seat.id!] === undefined)}>Flip &amp; tally</button>
        </>}
        {error && <p role="alert">{error}</p>}
        <button type="button" disabled={busy} onClick={() => dialog.current?.close()}>Close</button>
      </form>
    </dialog>
  </>;
}
