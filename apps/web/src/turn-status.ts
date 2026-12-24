/** One status line in two places: the header has room for whose turn it is, and the bar under the table for what to do.
 * `whose` is the one player the table waits for, or null for several. `name` is apart from `turn`, so a long one gives way to the rest.
 * Every word of `status` is in `whole`, for a screen reader. */
export function splitStatus(status: string, yourTurn: boolean, whose: string | null): { name: string; turn: string; note: string; whole: string } {
  if (!yourTurn) return { name: whose ?? '', turn: whose ? '’s turn' : 'Waiting', note: status, whole: status };
  const said = /^(.*?)\byour turn\b[\s:·,.–—-]*(.*)$/is.exec(status);
  const rest = said ? said[2] : status;
  return { name: '', turn: 'Your turn', note: `${said?.[1] ?? ''}${rest.charAt(0).toUpperCase()}${rest.slice(1)}`.trim(), whole: status };
}
