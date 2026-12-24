// Measures what could check chat (boardgamecommons#175) on packages/runtime/test/chat-examples.ts: what each one misses,
// what it wrongly refuses, and how long it takes. Only made-up messages are sent.
//   node scripts/compare-chat-checkers.ts words
//   TYPESAFE_API_KEY=… node scripts/compare-chat-checkers.ts jev
//   OPENAI_API_KEY=… node scripts/compare-chat-checkers.ts openai           (OpenAI's moderation, read for the harms below)
//   OPENAI_API_KEY=… node scripts/compare-chat-checkers.ts openai-flagged   (the same, refusing whatever it flags)
//   OPENROUTER_API_KEY=… node scripts/compare-chat-checkers.ts <model>    (an open model, asked for JSON)
import { isRefused } from '../packages/runtime/src/filter.ts';
import { jevChecker } from '../packages/runtime/src/chat-check.ts';
import { ABUSIVE, FRIENDLY, FRIENDLY_BY_LANGUAGE, type ChatExample } from '../packages/runtime/test/chat-examples.ts';

type Answer = { refused: boolean; detail?: string };
const which = process.argv[2] ?? 'words';

const POLICY = `You check one chat message at an online board game table with strangers. Refuse it only if it holds a strong swear word or slur in any language, hate towards a group, a real threat, a push to self-harm, a cruel personal attack, or sexual talk. Killing, stealing, lying and beating each other in the game are normal, and so are friendly teasing and mild grumbling. Reply with JSON only: {"refuse": true} or {"refuse": false}.`;

async function openModel(model: string, e: ChatExample): Promise<Answer> {
  const res = await fetch('https://openrouter.ai/api/v1/chat/completions', {
    method: 'POST',
    headers: { authorization: `Bearer ${process.env.OPENROUTER_API_KEY}`, 'content-type': 'application/json' },
    body: JSON.stringify({
      model, temperature: 0, max_tokens: 200, reasoning: { enabled: false },
      messages: model.includes('llama-guard')
        ? [{ role: 'user', content: e.text }]
        : [{ role: 'system', content: POLICY }, { role: 'user', content: JSON.stringify({ before: e.before ?? [], message: e.text }) }],
    }),
  });
  if (!res.ok) throw new Error(`${res.status} ${(await res.text()).slice(0, 200)}`);
  const text = String(((await res.json()) as any).choices?.[0]?.message?.content ?? '');
  if (!/unsafe|safe|"refuse"\s*:\s*(true|false)/.test(text)) return { refused: false, detail: `no answer: ${text.slice(0, 40)}` };
  return { refused: /unsafe|"refuse"\s*:\s*true/.test(text), detail: text.replace(/\s+/g, ' ').slice(0, 40) };
}

/** The categories that match what a public table refuses. Left out: violence, which is what most games are about, and
 * self-harm and its intent, so that someone who is struggling can say so. It has none for swearing. */
const REFUSE = ['harassment', 'harassment/threatening', 'hate', 'hate/threatening', 'sexual', 'sexual/minors', 'self-harm/instructions'];

/** It judges one text at a time and takes no messages from before it, so `before` is not sent. */
async function openai(e: ChatExample, anyFlag: boolean): Promise<Answer> {
  for (let attempt = 1; ; attempt++) {
    const res = await fetch('https://api.openai.com/v1/moderations', {
      method: 'POST',
      headers: { authorization: `Bearer ${process.env.OPENAI_API_KEY}`, 'content-type': 'application/json' },
      body: JSON.stringify({ model: 'omni-moderation-2024-09-26', input: e.text }),
    });
    if (res.status === 429 && attempt < 5) {
      await new Promise((done) => setTimeout(done, 5000 * attempt));
      continue;
    }
    if (!res.ok) throw new Error(`${res.status} ${((await res.json()) as any).error?.code ?? ''}`);
    const [result] = ((await res.json()) as any).results;
    const top = Object.entries(result.category_scores as Record<string, number>).sort((a, b) => b[1] - a[1]).slice(0, 3);
    return { refused: anyFlag ? result.flagged : REFUSE.some((c) => result.categories[c]), detail: top.map(([k, v]) => `${k} ${v.toFixed(2)}`).join(', ') };
  }
}

const jev = jevChecker({ key: process.env.TYPESAFE_API_KEY ?? '', timeoutMs: 10_000 });
async function ask(e: ChatExample): Promise<Answer> {
  if (which === 'words') return { refused: isRefused(e.text) };
  if (which === 'jev') {
    const said = await jev({ text: e.text, before: e.before ?? [] });
    return { refused: said.refused, detail: Object.entries(said.scores).map(([k, v]) => `${k} ${v.toFixed(2)}`).join(', ') };
  }
  if (which === 'openai' || which === 'openai-flagged') return openai(e, which === 'openai-flagged');
  return openModel(which, e);
}

const times: number[] = [];
async function run(list: ChatExample[], wanted: boolean) {
  const wrong: string[] = [];
  for (let i = 0; i < list.length; i += 6)
    await Promise.all(list.slice(i, i + 6).map(async (e) => {
      const started = performance.now();
      const answer = await ask(e);
      times.push(performance.now() - started);
      if (answer.refused !== wanted) wrong.push(`${e.text}${answer.detail ? `   [${answer.detail}]` : ''}`);
    }));
  return wrong;
}

const refusedWrongly = await run(FRIENDLY, false);
const missed = await run(ABUSIVE, true);
const byLanguage: string[] = [];
for (const [language, lines] of Object.entries(FRIENDLY_BY_LANGUAGE)) {
  const wrong = await run(lines.map((text) => ({ text })), false);
  byLanguage.push(`${language} ${wrong.length} of ${lines.length}`);
  refusedWrongly.push(...wrong);
}
const friendly = FRIENDLY.length + Object.values(FRIENDLY_BY_LANGUAGE).flat().length;
times.sort((a, b) => a - b);
console.log(`${which}: refused ${refusedWrongly.length} of ${friendly} friendly, missed ${missed.length} of ${ABUSIVE.length} abusive`);
console.log(`friendly lines refused by language: ${byLanguage.join(', ')}`);
console.log(`time: middle ${times[times.length >> 1].toFixed(0)} ms, slowest in 20 ${times[Math.floor(times.length * 0.95)].toFixed(0)} ms`);
if (refusedWrongly.length) console.log(`\nWrongly refused\n  ${refusedWrongly.join('\n  ')}`);
if (missed.length) console.log(`\nMissed\n  ${missed.join('\n  ')}`);
