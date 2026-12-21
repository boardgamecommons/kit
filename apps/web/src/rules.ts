// Structured rulebooks for the play shell table drawer and Help dialog.
// Harbour Watch rules are derived directly from harbour-watch/rules.json.

export type RuleSectionId = 'overview' | 'roles-setup' | 'turn-phases' | 'actions' | 'win-conditions';

export type RuleSection = {
  id: RuleSectionId;
  label: string;
  badge?: string;
  summary: string;
  steps?: string[];
  bullets?: { term?: string; text: string }[];
  footnote?: string;
};

export type GameRulebook = {
  gameId: string;
  title: string;
  seats: string;
  sections: RuleSection[];
};

/** Locked Harbour Watch rules specification (harbour-watch/rules.json). */
export const HARBOUR_WATCH_RULES_SPEC = {
  schemaVersion: '1',
  gameId: 'harbour-watch',
  seats: { min: 5, max: 8 },
  status: 'locked',
  state: [
    { name: 'seats', initial: 'The seats in join order.' },
    { name: 'roles', initial: "One role id each, shuffled: 2 Smugglers (x1, x2) at 5-6 seats, 3 at 7-8; the rest Wardens (w1...). Smugglers also see each other's." },
    { name: 'master', initial: 'A random seat, by the match rng.' },
    { name: 'deck', initial: 'All 26 crates from cards.csv (16 clean, 10 contraband), shuffled, less those dealt.' },
    { name: 'discard', initial: 'Empty; reshuffled into the deck when it holds fewer than 5.' },
    { name: 'hands', initial: '2 crates each.' },
  ],
  phases: [
    { id: 'nominate', active: 'turn' },
    { id: 'vote', active: 'simultaneous' },
    { id: 'stamp', active: 'simultaneous' },
    { id: 'search', active: 'turn' },
    { id: 'detain', active: 'turn' },
    { id: 'over', active: 'turn' },
  ],
  actions: [
    { kind: 'nominate', phases: ['nominate'], params: { seat: 'A free seat other than the Harbourmaster and the last Inspector.' }, revealsHidden: false },
    { kind: 'vote', phases: ['vote'], params: { vote: 'aye or nay' }, revealsHidden: true },
    { kind: 'stamp', phases: ['stamp'], params: { card: "A crate id in the acting seat's hand." }, revealsHidden: true },
    { kind: 'search', phases: ['search'], params: { seat: 'Another free seat.' }, revealsHidden: true },
    { kind: 'detain', phases: ['detain'], params: { seat: 'Another free seat.' }, revealsHidden: true },
  ],
  invariants: [
    { id: 'roles-stay-hidden', rule: "A Warden never sees another seat's role until it is detained or the game ends; a Smuggler sees only the other Smugglers'." },
    { id: 'stamps-anonymous', rule: 'A pending vote or stamp is in no frame; a revealed inspection lists its crates sorted, never by seat.' },
    { id: 'crates-conserved', rule: 'Deck plus hands plus pending stamps plus discard always holds all 26 crates.' },
    { id: 'game-ends', rule: 'Every third round at the latest moves a track, and a track at 5 ends the game.' },
  ],
  decisions: [
    { id: 'teams', resolution: '2 Smugglers at 5–6 seats, 3 Smugglers at 7–8 seats.' },
    { id: 'vote-pass', resolution: 'A strict majority of free seats passes a nomination vote.' },
    { id: 'powers', resolution: "Search triggers at 2 and 4 cleared inspections; Detain triggers at 3 and 4 smuggled crates; a detained seat's role is revealed." },
    { id: 'blind-landing', resolution: 'After 3 failed votes in a row, the top crate lands unexamined and scores with no power.' },
    { id: 'all-detained', resolution: 'Wardens win immediately if every Smuggler is detained.' },
  ],
} as const;

const PHASE_COPY: Record<string, string> = {
  nominate: 'Nominate an Inspector — Harbourmaster picks a free watcher who was not the last Inspector.',
  vote: 'Simultaneous Vote (Aye or Nay) — every free seat votes secretly; strict majority passes.',
  stamp: 'Stamp Crates face down — Harbourmaster and Inspector each stamp a crate; results are shown sorted and anonymous.',
  search: 'Search — at 2 and 4 cleared inspections, view another free seat’s hand.',
  detain: 'Detain — at 3 and 4 smuggled crates, detain a free seat and reveal their role.',
};

const ACTION_COPY: Record<string, string> = {
  nominate: 'Nominate',
  vote: 'Vote',
  stamp: 'Stamp Crate',
  search: 'Search',
  detain: 'Detain',
};

function buildHarbourWatchRulebook(): GameRulebook {
  const spec = HARBOUR_WATCH_RULES_SPEC;
  const stateOf = (name: string) => spec.state.find((s) => s.name === name)?.initial;
  const decisionOf = (id: string) => spec.decisions.find((d) => d.id === id)?.resolution;

  return {
    gameId: 'harbour-watch',
    title: 'Harbour Watch',
    seats: `${spec.seats.min}–${spec.seats.max} players`,
    sections: [
      {
        id: 'overview',
        label: 'Overview',
        badge: '5–8P',
        summary: 'Hidden-role night watch at the harbour. Wardens protect the docks while Smugglers know each other and slip contraband crates past inspection.',
        bullets: [
          { term: 'Teams', text: decisionOf('teams')! },
          { term: 'Vote pass', text: decisionOf('vote-pass')! },
          { term: '3 failed votes', text: decisionOf('blind-landing')! },
        ],
      },
      {
        id: 'roles-setup',
        label: 'Roles & Setup',
        summary: `Played with ${spec.seats.min}–${spec.seats.max} seats and a 26-crate deck (16 clean, 10 contraband).`,
        bullets: [
          { term: 'Roles', text: stateOf('roles')! },
          { term: 'Deck', text: stateOf('deck')! },
          { term: 'Hands', text: stateOf('hands')! },
          { term: 'First Harbourmaster', text: stateOf('master')! },
          { term: 'Discard', text: stateOf('discard')! },
        ],
      },
      {
        id: 'turn-phases',
        label: 'Turn Phases',
        badge: 'Active',
        summary: 'Each round follows nomination, simultaneous vote, anonymous crate stamping, and triggered inspection powers.',
        steps: spec.phases.filter((p) => p.id !== 'over').map((p) => PHASE_COPY[p.id] ?? p.id),
        footnote: decisionOf('powers'),
      },
      {
        id: 'actions',
        label: 'Actions',
        summary: 'Actions available during each phase for free (non-detained) seats:',
        bullets: spec.actions.map((a) => ({
          term: `${ACTION_COPY[a.kind] ?? a.kind} (${a.phases.join(', ')})`,
          text: Object.entries(a.params).map(([k, v]) => `${k}: ${v}`).join(' · '),
        })),
      },
      {
        id: 'win-conditions',
        label: 'Win Conditions',
        badge: 'Core',
        summary: 'Wardens win with 5 cleared inspections or by detaining all Smugglers. Smugglers win with 5 smuggled crates.',
        bullets: [
          { term: 'Wardens', text: decisionOf('all-detained')! },
          ...spec.invariants.map((inv) => ({ term: inv.id.replace(/-/g, ' '), text: inv.rule })),
        ],
      },
    ],
  };
}

export const SHELL_RULEBOOKS: Record<string, GameRulebook> = {
  'harbour-watch': buildHarbourWatchRulebook(),
  hearts: {
    gameId: 'hearts',
    title: 'Hearts',
    seats: '4 players',
    sections: [
      { id: 'overview', label: 'Overview', badge: '4P', summary: 'Four-player trick-taking: avoid Hearts (1 pt) and the Queen of Spades (13 pts), or capture all 26 to Shoot the Moon.' },
      {
        id: 'roles-setup',
        label: 'Roles & Setup',
        summary: '13 cards dealt to each seat. Pass 3 cards before tricks begin (left, right, across, hold).',
        bullets: [{ term: 'Opening lead', text: 'The holder of the 2 of Clubs leads trick 1.' }],
      },
      {
        id: 'turn-phases',
        label: 'Turn Phases',
        badge: 'Active',
        summary: 'Pass 3 cards, play 13 tricks following suit, then score penalty cards.',
        steps: ['Pass 3 cards simultaneously (except hold hands).', 'Follow suit when able; Hearts cannot lead until broken.', 'Score Hearts (+1) and Queen of Spades (+13).'],
      },
      {
        id: 'actions',
        label: 'Actions',
        summary: 'Select cards to pass or play one legal card on your turn.',
        bullets: [{ term: 'Pass / Play', text: 'Confirm your selection in the turn bar to lock it in.' }],
      },
      { id: 'win-conditions', label: 'Win Conditions', badge: 'Core', summary: 'Lowest score wins once any player reaches 100 points. Taking all 26 penalty points gives 0 to you and +26 to opponents.' },
    ],
  },
  hex: {
    gameId: 'hex',
    title: 'Hex',
    seats: '2 players',
    sections: [
      { id: 'overview', label: 'Overview', badge: '2P', summary: 'Two-player connection duel on an 11×11 rhombus board with no draws.' },
      { id: 'roles-setup', label: 'Roles & Setup', summary: 'Each player owns one pair of opposite borders on an initially empty grid.' },
      {
        id: 'turn-phases',
        label: 'Turn Phases',
        badge: 'Active',
        summary: 'Alternate placing one stone per turn.',
        steps: ['Seat 1 places the opening stone.', 'Seat 2 may invoke Swap on turn 2 or place a stone.', 'Alternate placements until one side bridges its two borders.'],
      },
      { id: 'actions', label: 'Actions', summary: 'Place a stone on any empty hex, or swap on turn 2.' },
      { id: 'win-conditions', label: 'Win Conditions', badge: 'Core', summary: 'First player to connect their two opposite edges with an unbroken chain wins.' },
    ],
  },
  terraces: {
    gameId: 'terraces',
    title: 'Terraces',
    seats: '2–4 players',
    sections: [
      { id: 'overview', label: 'Overview', badge: '2–4P', summary: 'Draft stepped valley tiles and channel mountain spring water downhill to irrigate crops.' },
      { id: 'roles-setup', label: 'Roles & Setup', summary: 'Start around the central spring ridge with an open tile market.' },
      {
        id: 'turn-phases',
        label: 'Turn Phases',
        badge: 'Active',
        summary: 'Draft, orient, and place one terrace tile each turn.',
        steps: ['Pick a tile from the market.', 'Place it adjacent to existing tiles respecting elevation contours.', 'Score irrigated crop channels.'],
      },
      { id: 'actions', label: 'Actions', summary: 'Draft a valley tile and confirm its board placement.' },
      { id: 'win-conditions', label: 'Win Conditions', badge: 'Core', summary: 'Highest total irrigation and terrace score when the final tile is placed wins.' },
    ],
  },
};

export function rulebookFor(gameId: string): GameRulebook {
  if (SHELL_RULEBOOKS[gameId]) return SHELL_RULEBOOKS[gameId];
  const title = gameId ? gameId.replace(/[-_]/g, ' ').replace(/\b\w/g, (c) => c.toUpperCase()) : 'Game';
  return {
    gameId: gameId || 'game',
    title,
    seats: 'Active table',
    sections: [
      { id: 'overview', label: 'Overview', summary: `${title} is running on Board Game Commons. Follow the turn status banner at the top of the table.` },
      { id: 'roles-setup', label: 'Roles & Setup', summary: 'Seats and private hands are dealt automatically when the table starts.' },
      { id: 'turn-phases', label: 'Turn Phases', summary: 'Watch the turn banner to see whose turn it is and confirm your chosen move.' },
      { id: 'actions', label: 'Actions', summary: 'Propose a legal move on the game board, then confirm it in the action bar (or undo before hidden info is revealed).' },
      { id: 'win-conditions', label: 'Win Conditions', badge: 'Core', summary: 'When the match ends, winners appear in the status banner and you can rate the game or start a rematch.' },
    ],
  };
}
