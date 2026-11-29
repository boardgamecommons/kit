// The generic game UI: lists the seat's legal moves as buttons and the seat's view as text. Hosted in the
// sandboxed frame for a game version that ships no UI of its own, such as the check fixtures. It is a debugging
// view, not a pattern for game UIs: those use ADR 0005's stack, as packages/cli/templates/cards/ui/ does.
import { connectToShell, useTokens, type Json, type ToGame } from '@boardgamecommons/core';

useTokens();
const style = document.createElement('style');
style.textContent = `*{box-sizing:border-box}
body{margin:0;padding:var(--bgc-space-3);font-family:var(--bgc-font);background:var(--bgc-surface);color:var(--bgc-ink);line-height:1.4}
h2{font-size:var(--bgc-text-lg);margin:0 0 var(--bgc-space-2)}
.moves{display:flex;flex-wrap:wrap;gap:var(--bgc-space-2);margin-bottom:var(--bgc-space-4)}
button{font:inherit;min-width:var(--bgc-target);min-height:var(--bgc-target);padding:0 var(--bgc-space-3);border-radius:var(--bgc-radius);
  border:2px solid var(--bgc-legal);background:var(--bgc-legal-bg);color:var(--bgc-ink);cursor:pointer}
button[aria-pressed=true]{background:var(--bgc-accent);border-color:var(--bgc-accent);color:var(--bgc-on-accent)}
button:focus-visible{outline:3px solid var(--bgc-focus);outline-offset:2px}
dl{display:grid;grid-template-columns:max-content minmax(0,1fr);gap:var(--bgc-space-1) var(--bgc-space-3);margin:0}
dt{font-weight:600}dd{margin:0;overflow-wrap:anywhere}`;
document.head.append(style);

const main = document.getElementById('game')!;
const el = (tag: string, text?: string) => Object.assign(document.createElement(tag), text === undefined ? {} : { textContent: text });
const isLeaf = (v: Json) => v === null || typeof v !== 'object';
const label = (m: Json) => (m !== null && typeof m === 'object' && !Array.isArray(m) ? Object.values(m).filter(isLeaf).join(' ') : JSON.stringify(m));
const text = (v: Json): string => (Array.isArray(v) && v.every(isLeaf) ? v.join(', ') || 'none' : isLeaf(v) ? String(v) : JSON.stringify(v));

let shell: { propose(move: Json): void } | undefined;
connectToShell(render).then((s) => (shell = s));

function render({ frame, pending }: ToGame) {
  const focused = document.activeElement?.getAttribute('data-move-index');
  const yours = frame.seat !== null && frame.activeSeats.includes(frame.seat);
  const moves = el('div');
  moves.className = 'moves';
  frame.legalMoves.forEach((m, i) => {
    const b = el('button', label(m)) as HTMLButtonElement;
    b.dataset.moveIndex = String(i);
    b.setAttribute('aria-pressed', String(JSON.stringify(m) === JSON.stringify(pending)));
    b.onclick = () => shell?.propose(m);
    moves.append(b);
  });
  if (!frame.legalMoves.length) moves.append(el('p', frame.outcome ? 'The game is over.' : 'No moves for you right now.'));
  const view = el('dl');
  const v = frame.view;
  for (const [k, val] of v !== null && typeof v === 'object' && !Array.isArray(v) ? Object.entries(v) : [['view', v] as [string, Json]])
    view.append(el('dt', k), el('dd', text(val)));
  main.replaceChildren(el('h2', yours ? 'Your moves' : 'Moves'), moves, el('h2', 'What you can see'), view);
  if (focused) (main.querySelector(`[data-move-index="${focused}"]`) as HTMLElement | null)?.focus();
}
