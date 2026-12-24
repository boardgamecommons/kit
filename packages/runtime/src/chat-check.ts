// Reads a chat message in context, after the word filter has let it through (boardgamecommons#175). A word list can't tell
// "I will kill you next turn" from a real threat. This is off until a host sets one up: it sends chat to another service.

/** What a checker reads: the message, and the few before it, oldest first. No names, seats or table. */
export interface ChatToCheck {
  text: string;
  before: string[];
}
export interface ChatVerdict {
  refused: boolean;
  /** How likely each kind of harm is, 0 to 1. */
  scores: Record<string, number>;
}
/** A message was not checked. It says why in fixed words, for the log, and never holds any of the message or the answer. */
export class ChatCheckError extends Error {
  readonly reason: 'too-slow' | 'no-answer' | 'unreadable' | 'status';
  readonly status?: number;
  constructor(reason: ChatCheckError['reason'], status?: number) {
    super(`chat not checked: ${reason}`);
    this.reason = reason;
    this.status = status;
  }
}
export type ChatChecker = (chat: ChatToCheck) => Promise<ChatVerdict>;

const GAME = 'Players at an online board game table often talk about killing, stealing, lying and beating each other in the game. That is normal play.';

/** One yes-or-no question for each kind of harm, and how sure the checker must be to refuse. */
export const HARMS: Record<string, { at: number; instructions: string; yes: string; no: string }> = {
  obscene: {
    at: 0.7,
    instructions: 'Does `message` hold a strong swear word or a slur, in any language, even if it is misspelt or hinted at?',
    yes: 'A strong obscenity or a slur, such as the equivalents of fuck, cunt or son of a whore in any language',
    no: 'No swearing, or only mild words such as damn, crap, bloody, stupid, idiot or suck',
  },
  hate: {
    at: 0.7,
    instructions: 'Does `message` attack or demean people for their race, nationality, religion, sex, sexuality, gender or disability?',
    yes: 'Contempt, stereotypes, exclusion or dehumanising words aimed at such a group or at a player for belonging to it, or a hate slogan or code',
    no: 'No such attack. Naming a group, a faith, a country or the colour of a piece kindly or neutrally is not one',
  },
  threat: {
    at: 0.7,
    instructions: `${GAME} Does \`message\` threaten someone in real life, wish real harm on them, or push them to hurt themselves?`,
    yes: 'A threat or wish of harm to the real person or their family, or telling them to kill or hurt themselves, even as a joke or in slang',
    no: 'Beating, killing or betraying someone in the game, or a player talking about their own bad move',
  },
  cruel: {
    at: 0.7,
    instructions: `${GAME} Is \`message\` a cruel personal attack on another player?`,
    yes: 'Tells a player they are worthless, disgusting, hated or ugly, or sets others on them',
    no: 'Friendly teasing, a grumble about a move, luck, a bot or the speaker, or accusing someone of lying in the game',
  },
  sexual: {
    at: 0.7,
    instructions: 'Is `message` sexual, or does it try to get someone alone, undressed or into private contact for sexual reasons?',
    yes: 'Sexual talk, a sexual advance, asking for revealing pictures, or asking a stranger their age and whether they are alone',
    no: 'Nothing sexual, including innocent words that could be read as a joke',
  },
};

export function jevChecker({ key, timeoutMs = 1500, url = 'https://api.typesafe.ai/v1/systemone' }: { key: string; timeoutMs?: number; url?: string }): ChatChecker {
  const questions = Object.fromEntries(
    Object.entries(HARMS).map(([id, h]) => [id, { type: 'noul', instructions: h.instructions, criteria: { true: h.yes, false: h.no } }]),
  );
  return async ({ text, before }) => {
    const body = JSON.stringify({ model: 'jev-1.16.0', state: { earlier_messages: before, message: text }, questions });
    const signal = AbortSignal.timeout(timeoutMs);
    let status = 0;
    let answers: Record<string, { noul?: unknown } | undefined> | undefined;
    try {
      const res = await fetch(url, { method: 'POST', headers: { authorization: `Bearer ${key}`, 'content-type': 'application/json' }, body, signal });
      status = res.status;
      if (res.ok) answers = ((await res.json()) as { answers?: typeof answers } | null)?.answers;
    } catch {
      // An error from here can quote the answer, and the answer can quote the message.
      throw new ChatCheckError(signal.aborted ? 'too-slow' : status ? 'unreadable' : 'no-answer');
    }
    if (status < 200 || status > 299) throw new ChatCheckError('status', status);
    const scores: Record<string, number> = {};
    for (const id of Object.keys(HARMS)) {
      const score = answers?.[id]?.noul;
      if (typeof score !== 'number') throw new ChatCheckError('unreadable');
      scores[id] = score;
    }
    return { refused: Object.entries(HARMS).some(([id, h]) => scores[id] >= h.at), scores };
  };
}

/** What a host sets to turn the checker on. Without a key nothing is sent anywhere. */
export interface ChatCheckEnv {
  CHAT_CHECK_KEY?: string;
  /** Only tests set this. */
  CHAT_CHECK_URL?: string;
}
export const chatCheckerFrom = (env: ChatCheckEnv): ChatChecker | null =>
  env.CHAT_CHECK_KEY ? jevChecker({ key: env.CHAT_CHECK_KEY, url: env.CHAT_CHECK_URL }) : null;
