// A chosen move, not yet confirmed, while other players act. The shell offers it back on the next frame, and a game that says the question has not
// changed (GameUi.decision) keeps it. Pure, so node can test it.
import type { ToGame } from '@boardgamecommons/core';

export type Decision = string | number | undefined;

/** The message to show: the one sent, or with the offered move waiting again. `was` is the question the last waiting move answered. */
export const keeping = (was: Decision, sent: ToGame, now: Decision): ToGame =>
  sent.lapsed !== undefined && now !== undefined && was === now ? { ...sent, pending: sent.lapsed } : sent;

/** The question to remember once `shown` is on the table. */
export const answered = (shown: ToGame, now: Decision): Decision => (shown.pending === null ? undefined : now);
