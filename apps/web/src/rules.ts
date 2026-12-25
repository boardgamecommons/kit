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
  /** False for a game that is not on Home: Help offers its rules only at its own table. */
  listed?: false;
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
    { name: 'roles', initial: "One role id each, shuffled: 2 Smugglers (x1, x2) at 5-6 seats, 3 at 7-8 (2 if the table sets the Smugglers option to Two); the rest Wardens (w1...). Smugglers also see each other's, unless the table turns that option off." },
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
    { id: 'roles-stay-hidden', rule: "A Warden never sees another seat's role until it is detained or the game ends; a Smuggler sees only the other Smugglers', and not even those when the crew option is off." },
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

function buildHarbourWatchRulebook(): GameRulebook {
  return {
    gameId: 'harbour-watch',
    title: 'Harbour Watch',
    seats: '5–8 players',
    sections: [
      {
        id: 'overview',
        label: 'Overview',
        badge: '5–8P',
        summary: 'Hidden-role night watch at the harbour. Wardens protect the docks while Smugglers know each other and slip contraband crates past inspection.',
        bullets: [
          { term: 'Teams', text: '2 Smugglers in 5–6 player games and 3 Smugglers in 7–8 player games; all other players are Wardens.' },
          { term: 'Passing a vote', text: 'A strict majority of free players passes a nomination vote.' },
          { term: 'Three failed votes', text: 'After 3 failed votes in a row, the top crate from the deck lands unexamined and scores with no power.' },
        ],
      },
      {
        id: 'roles-setup',
        label: 'Roles & Setup',
        summary: 'Played with 5–8 players and a 26-crate deck (16 clean, 10 contraband).',
        bullets: [
          { term: 'Roles', text: 'Roles are dealt secretly at the start: 2 Smugglers with 5–6 players or 3 with 7–8 players, and the rest Wardens. Smugglers know who the other Smugglers are.' },
          { term: 'Table options', text: 'A table can keep the Smugglers from knowing each other, and 7 or 8 players can play against 2 Smugglers instead of 3.' },
          { term: 'Deck', text: 'The 26-crate deck (16 clean, 10 contraband) is shuffled at the start of the match.' },
          { term: 'Hands', text: 'Each player starts with 2 crates in hand.' },
          { term: 'First Harbourmaster', text: 'One player is chosen at random to start as Harbourmaster.' },
          { term: 'Discard', text: 'Used crates go to the discard pile, which is reshuffled into the deck whenever fewer than 5 crates remain.' },
        ],
      },
      {
        id: 'turn-phases',
        label: 'Turn Phases',
        summary: 'Each round follows nomination, simultaneous secret voting, anonymous crate stamping, and triggered inspection powers.',
        steps: [
          'Nominate an Inspector — the Harbourmaster chooses a free player who was not the previous Inspector.',
          'Simultaneous Vote (Aye or Nay) — every free player votes secretly; a strict majority passes.',
          'Stamp Crates face down — the Harbourmaster and Inspector each stamp one crate from hand; results are revealed sorted and anonymous.',
          'Search — at 2 and 4 cleared inspections, view another free player’s hand.',
          'Detain — at 3 and 4 smuggled crates, detain a free player and reveal their role.',
        ],
        footnote: 'Search triggers at 2 and 4 cleared inspections; Detain triggers at 3 and 4 smuggled crates, revealing the detained player’s role.',
      },
      {
        id: 'actions',
        label: 'Actions',
        summary: 'Actions available during each phase for free (non-detained) players:',
        bullets: [
          { term: 'Nominate', text: 'During nomination, the Harbourmaster selects a free player other than themselves and the previous Inspector.' },
          { term: 'Vote', text: 'During voting, every free player secretly votes Aye or Nay on the nominated Inspector.' },
          { term: 'Stamp Crate', text: 'During stamping, the Harbourmaster and Inspector each secretly choose one crate from their hand to stamp.' },
          { term: 'Search', text: 'When Search triggers, the active player inspects another free player’s hand.' },
          { term: 'Detain', text: 'When Detain triggers, the active player detains another free player and reveals their role.' },
        ],
      },
      {
        id: 'win-conditions',
        label: 'Win Conditions',
        badge: 'Core',
        summary: 'Wardens win with 5 cleared inspections or by detaining all Smugglers. Smugglers win with 5 smuggled crates.',
        bullets: [
          { term: 'Detaining all Smugglers', text: 'Wardens win immediately if every Smuggler is detained.' },
          { term: 'Hidden roles', text: 'Wardens never see another player’s role until that player is detained or the match ends; Smugglers see only their fellow Smugglers.' },
          { term: 'Anonymous stamps', text: 'Pending votes and stamps stay secret until everyone locks in, and revealed inspection crates are always shown sorted rather than by player.' },
          { term: 'Crate conservation', text: 'All 26 crates remain in play across the deck, hands, pending stamps, and discard pile.' },
          { term: 'Guaranteed progress', text: 'At least every third round advances a track, and reaching 5 on either track ends the match.' },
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
        bullets: [
          { term: 'Opening lead', text: 'The holder of the 2 of Clubs leads trick 1.' },
          { term: 'Passing cards off', text: 'Every hand is kept as dealt.' },
        ],
      },
      {
        id: 'turn-phases',
        label: 'Turn Phases',
        summary: 'Pass 3 cards, play 13 tricks following suit, then score penalty cards.',
        steps: ['Pass 3 cards simultaneously (except hold hands).', 'Follow suit when able; Hearts cannot lead until broken.', 'Score Hearts (+1) and Queen of Spades (+13).'],
      },
      {
        id: 'actions',
        label: 'Actions',
        summary: 'Select cards to pass or play one legal card on your turn.',
        bullets: [{ term: 'Pass / Play', text: 'Confirm your selection in the turn bar to lock it in.' }],
      },
      { id: 'win-conditions', label: 'Win Conditions', badge: 'Core', summary: 'Lowest score wins once any player reaches 100 points. Taking all 26 penalty points shoots the moon.', bullets: [{ term: 'Shooting the moon', text: 'Opponents take 26 each. At a table set to “Shooter −26”, you lose 26 instead.' }] },
    ],
  },
  hex: {
    gameId: 'hex',
    title: 'Hex',
    seats: '2 players',
    sections: [
      { id: 'overview', label: 'Overview', badge: '2P', summary: 'Two-player connection duel on a rhombus board with no draws.' },
      { id: 'roles-setup', label: 'Roles & Setup', summary: 'Each player owns one pair of opposite borders on an initially empty grid.', bullets: [{ term: 'Board size', text: '11×11, or 7×7, 9×9 or 13×13.' }] },
      {
        id: 'turn-phases',
        label: 'Turn Phases',
        summary: 'Alternate placing one stone per turn.',
        steps: ['Seat 1 places the opening stone.', 'Seat 2 may invoke Swap on turn 2 or place a stone.', 'Alternate placements until one side bridges its two borders.'],
      },
      { id: 'actions', label: 'Actions', summary: 'Place a stone on any empty hex, or swap on turn 2.' },
      { id: 'win-conditions', label: 'Win Conditions', badge: 'Core', summary: 'First player to connect their two opposite edges with an unbroken chain wins.' },
    ],
  },
  go: {
    gameId: 'go',
    title: 'Go',
    seats: '2 players',
    listed: false,
    sections: [
      { id: 'overview', label: 'Overview', badge: '2P', summary: 'Surround more of the board than your opponent, with stones that never move.' },
      {
        id: 'roles-setup',
        label: 'Roles & Setup',
        summary: 'Black plays first on an empty board. White gets komi, extra points for going second.',
        bullets: [
          { term: 'Board', text: '9×9, 13×13 or 19×19.' },
          { term: 'Black’s handicap', text: '2 to 9 black stones start on the board, and White plays first.' },
          { term: 'White’s komi', text: '7½ points, or ½ with a handicap, unless the table sets another number.' },
        ],
      },
      {
        id: 'turn-phases',
        label: 'Turn Phases',
        summary: 'Take turns to place one stone or pass. Two passes in a row begin the count.',
        steps: ['Place a stone on any empty point, or pass.', 'Take every enemy group left with no empty point beside it.', 'After two passes, both players mark the dead stones and agree.'],
        footnote: 'If you don’t agree on what is dead, choose Play on. The next two passes then end the game, and every stone on the board counts as alive.',
      },
      {
        id: 'actions',
        label: 'Actions',
        summary: 'Place, pass, mark dead stones, agree or play on.',
        bullets: [
          { term: 'Liberties', text: 'The empty points next to a group along the lines. A group with none is taken off.' },
          { term: 'Not allowed', text: 'A stone that would have no liberties and takes nothing, or a move that brings back any earlier position.' },
        ],
      },
      {
        id: 'win-conditions',
        label: 'Win Conditions',
        badge: 'Core',
        summary: 'One point for each of your stones on the board and each empty point only you surround. White adds komi. The higher score wins.',
        bullets: [{ term: 'Bots', text: 'The bot is a beginner’s opponent on 9×9 and weaker still on 13×13 and 19×19, at every level.' }],
      },
    ],
  },
  crokinole: {
    gameId: 'crokinole',
    title: 'Crokinole',
    seats: '2 to 4 players',
    listed: false,
    sections: [
      { id: 'overview', label: 'Overview', badge: '2–4P', summary: 'Flick wooden discs at a hole in the middle of a round board, and knock your rivals’ discs off it.' },
      {
        id: 'roles-setup',
        label: 'Roles & Setup',
        summary: 'Two sit opposite with 12 discs each, three have 8 each, and four play in pairs, partners opposite, with 6 each.',
        bullets: [
          { term: 'Rings', text: '15 inside the pegs, then 10, then 5. The hole is worth 20.' },
          { term: 'Rounds', text: 'Two, four, six or eight. The start passes to the left each round.' },
        ],
      },
      {
        id: 'turn-phases',
        label: 'Turn Phases',
        summary: 'Put a disc on the outer line in the quarter in front of you, and flick it.',
        steps: ['With a rival disc on the board, a disc of yours must hit one.', 'With none, yours must reach the 15 ring or drop in the hole.', 'Otherwise the disc you flicked and every disc of yours it moved come off.'],
        footnote: 'A disc in the hole is a twenty, and is set aside. One in the ditch or on the outer line is out of the round.',
      },
      {
        id: 'actions',
        label: 'Actions',
        summary: 'Pull back and let go, harder for a longer pull. Or press where to aim, set the strength, and press your disc.',
        bullets: [{ term: 'Wobble', text: 'A disc leaves a little off your aim, and further off the harder you flick. It is the same for everybody.' }],
      },
      {
        id: 'win-conditions',
        label: 'Win Conditions',
        badge: 'Core',
        summary: 'After 24 flicks the best score takes 2 points, and sides that share it take 1 each. The most points after the last round wins.',
        bullets: [{ term: 'On a line', text: 'A disc that touches a line counts for the lower ring.' }],
      },
    ],
  },
  draughts: {
    gameId: 'draughts',
    title: 'Draughts',
    seats: '2 players',
    listed: false,
    sections: [
      { id: 'overview', label: 'Overview', badge: '2P', summary: 'Jump over the other player’s men to take them. Take them all, or leave them no move, to win.' },
      {
        id: 'roles-setup',
        label: 'Roles & Setup',
        summary: 'Men stand on the dark squares at each end of the board.',
        bullets: [
          { term: 'English', text: '12 men each on 8×8. Black plays first.' },
          { term: 'International', text: '20 men each on 10×10. White plays first.' },
        ],
      },
      {
        id: 'turn-phases',
        label: 'Turn Phases',
        summary: 'Take turns to move one man.',
        steps: ['If you can take, you have to. Jump over a man next to yours to the empty square behind it, and go on while the same man can take again.', 'If you can’t take, move a man one square forwards along a diagonal.', 'A man that ends its move on the far row becomes a king.'],
        footnote: 'International: you have to take the most men you can.',
      },
      {
        id: 'actions',
        label: 'Actions',
        summary: 'Move a man or a king, or take with one.',
        bullets: [
          { term: 'Men', text: 'Move forwards. They take forwards only in the English game, and backwards too in the international one.' },
          { term: 'Kings', text: 'Move and take both ways: one square at a time in the English game, any distance in the international one.' },
        ],
      },
      { id: 'win-conditions', label: 'Win Conditions', badge: 'Core', summary: 'You win when the other player can’t move. It is a draw if a position comes up three times, or after a long run of king moves with nothing taken.' },
    ],
  },
  reversi: {
    gameId: 'reversi',
    title: 'Reversi',
    seats: '2 players',
    listed: false,
    sections: [
      { id: 'overview', label: 'Overview', badge: '2P', summary: 'Trap lines of the other colour to turn them over. Most discs at the end wins.' },
      { id: 'roles-setup', label: 'Roles & Setup', summary: 'An 8×8 board starts with two discs of each colour crossed in the middle. Black plays first.' },
      {
        id: 'turn-phases',
        label: 'Turn Phases',
        summary: 'Take turns to place one disc.',
        steps: ['Place a disc so that a straight line of the other colour lies between it and another of yours.', 'Every disc trapped that way turns over, along rows, columns and diagonals.'],
        footnote: 'A player with nowhere to play is passed over.',
      },
      { id: 'actions', label: 'Actions', summary: 'Place a disc where it turns over at least one.' },
      { id: 'win-conditions', label: 'Win Conditions', badge: 'Core', summary: 'The game ends when neither player can move. Most discs wins, and equal discs is a draw.' },
    ],
  },
  chess: {
    gameId: 'chess',
    title: 'Chess',
    seats: '2 players',
    listed: false,
    sections: [
      { id: 'overview', label: 'Overview', badge: '2P', summary: 'Trap the other king. When it is attacked and can’t get away, it is checkmate, and you win.' },
      {
        id: 'roles-setup',
        label: 'Roles & Setup',
        summary: 'Each player has a king, a queen, two rooks, two bishops, two knights and eight pawns. White plays first.',
      },
      {
        id: 'turn-phases',
        label: 'Turn Phases',
        summary: 'Take turns to move one piece.',
        steps: ['Move a piece to an empty square, or onto one of theirs to take it.', 'If your king is in check, your move has to get it out.', 'A pawn that reaches the far row becomes a queen, rook, bishop or knight.'],
        footnote: 'You can never make a move that leaves your own king in check.',
      },
      {
        id: 'actions',
        label: 'Actions',
        summary: 'Only the knight jumps over other pieces.',
        bullets: [
          { term: 'King', text: 'One square in any direction.' },
          { term: 'Queen', text: 'Any distance along a row, a column or a diagonal.' },
          { term: 'Rook', text: 'Any distance along a row or a column.' },
          { term: 'Bishop', text: 'Any distance along a diagonal.' },
          { term: 'Knight', text: 'Two squares along a row or a column, then one to the side.' },
          { term: 'Pawn', text: 'One square forward, or two from where it started. It takes one square diagonally forward.' },
          { term: 'Castling', text: 'The king moves two squares towards a rook, and the rook lands on its other side. Neither may have moved, nothing may stand between them, and the king can’t start in, cross or land on an attacked square.' },
          { term: 'Taking in passing', text: 'When a pawn moves two squares and lands beside yours, your next move may take it as if it had moved one.' },
        ],
      },
      {
        id: 'win-conditions',
        label: 'Win Conditions',
        badge: 'Core',
        summary: 'Checkmate wins. A player may also resign on their turn.',
        bullets: [
          { term: 'Drawn at once', text: 'A player who isn’t in check has no move, neither side has enough left to give mate, the same position comes up five times, or seventy-five moves each go by with nothing taken and no pawn moved.' },
          { term: 'Claim a draw', text: 'On your turn, when the same position has come up three times, or fifty moves each have gone by with nothing taken and no pawn moved, or your next move can make it so.' },
          { term: 'Offer a draw', text: 'On your turn, before you move. The other player accepts, or turns it down by moving. Then wait ten of your moves to offer again.' },
        ],
      },
    ],
  },
  xiangqi: {
    gameId: 'xiangqi',
    title: 'Chinese Chess',
    seats: '2 players',
    listed: false,
    sections: [
      { id: 'overview', label: 'Overview', badge: '2P', summary: 'Trap the other general. Pieces stand where the lines cross, and a river runs between the two sides.' },
      {
        id: 'roles-setup',
        label: 'Roles & Setup',
        summary: 'Each player has a general, two advisors, two elephants, two horses, two chariots, two cannons and five soldiers. Red plays first.',
        footnote: 'The square with crossed lines at each end is that player’s palace.',
      },
      {
        id: 'turn-phases',
        label: 'Turn Phases',
        summary: 'Take turns to move one piece.',
        steps: ['Choose a piece.', 'Move it to an empty point, or onto one of theirs to take it.'],
        footnote: 'If your general is in check, your move has to end it. The two generals may never face each other along a file with nothing between them.',
      },
      {
        id: 'actions',
        label: 'Actions',
        summary: 'Only the cannon jumps, and only when it takes.',
        bullets: [
          { term: 'General', text: 'One point along a line, inside the palace.' },
          { term: 'Advisor', text: 'One point diagonally, inside the palace.' },
          { term: 'Elephant', text: 'Exactly two points diagonally, never across the river. A piece in the middle of the step blocks it.' },
          { term: 'Horse', text: 'One point along a line, then one diagonally outward. A piece on that first point blocks it.' },
          { term: 'Chariot', text: 'Any distance along a line.' },
          { term: 'Cannon', text: 'Moves like a chariot. To take, it has to jump over exactly one piece, of either side.' },
          { term: 'Soldier', text: 'One point forward. Once across the river, also one point sideways. Never back.' },
        ],
      },
      {
        id: 'win-conditions',
        label: 'Win Conditions',
        badge: 'Core',
        summary: 'Checkmate wins. So does leaving the other player without a move.',
        bullets: [
          { term: 'Same position again', text: 'The third time ends the game. A player who gave check with every move since the first time loses. So does one who kept chasing the same piece. Otherwise it is a draw.' },
          { term: 'Fifty moves', text: 'The game is a draw after fifty moves each with nothing taken.' },
          { term: 'By choice', text: 'A player may resign or offer a draw on their turn.' },
        ],
      },
    ],
  },
  shogi: {
    gameId: 'shogi',
    title: 'Shogi',
    seats: '2 players',
    listed: false,
    sections: [
      { id: 'overview', label: 'Overview', badge: '2P', summary: 'Trap the other king. What you take is yours: you can drop it back on the board, on your side.' },
      {
        id: 'roles-setup',
        label: 'Roles & Setup',
        summary: 'Each player has a king, a rook, a bishop, two golds, two silvers, two knights, two lances and nine pawns.',
        footnote: 'Both players’ pieces look the same. A piece belongs to whoever it points away from.',
      },
      {
        id: 'turn-phases',
        label: 'Turn Phases',
        summary: 'Take turns to do one of two things.',
        steps: ['Move a piece to an empty square, or onto one of theirs to take it into your hand.', 'Or drop a piece from your hand on any empty square.'],
        footnote: 'If your king is in check, your move has to end it. You can never leave your own king in check.',
      },
      {
        id: 'actions',
        label: 'Actions',
        summary: 'Only the knight jumps over other pieces.',
        bullets: [
          { term: 'King', text: 'One square in any direction.' },
          { term: 'Rook', text: 'Any distance along a rank or a file. Promoted, it is a dragon, and also steps one square diagonally.' },
          { term: 'Bishop', text: 'Any distance along a diagonal. Promoted, it is a horse, and also steps one square straight.' },
          { term: 'Gold', text: 'One square straight in any direction, or diagonally forward.' },
          { term: 'Silver', text: 'One square diagonally in any direction, or straight forward.' },
          { term: 'Knight', text: 'Two squares forward, then one to the side.' },
          { term: 'Lance', text: 'Any distance straight forward.' },
          { term: 'Pawn', text: 'One square straight forward. It takes the same way.' },
          { term: 'Promoting', text: 'A move into, inside or out of the far three ranks may promote the piece. A silver, knight, lance or pawn then moves like a gold. A piece that could never move again has to be promoted.' },
          { term: 'Dropping', text: 'Never where the piece could not move, and never promoted. Never a pawn on a file where you have one that isn’t promoted, or a pawn that gives checkmate.' },
        ],
      },
      {
        id: 'win-conditions',
        label: 'Win Conditions',
        badge: 'Core',
        summary: 'Checkmate wins. A player may also resign on their turn.',
        bullets: [
          { term: 'Same position again', text: 'The fourth time is a draw. But if one player gave check with every move since the first time, that player loses.' },
          { term: 'Entering', text: 'You may win on your turn with your king in the far three ranks and not in check, ten of your other pieces there, and 28 points if you play first or 27 if second. Count those pieces and your hand: 5 for a rook or a bishop, 1 for the rest.' },
          { term: '500 moves', text: 'The game is a draw, once nobody is in check.' },
        ],
      },
    ],
  },
  backgammon: {
    gameId: 'backgammon',
    title: 'Backgammon',
    seats: '2 players',
    listed: false,
    sections: [
      { id: 'overview', label: 'Overview', badge: '2P', summary: 'Race all 15 of your checkers home by the dice, and take them off first.' },
      {
        id: 'roles-setup',
        label: 'Roles & Setup',
        summary: 'Each player starts with two checkers on their 24 point, five on 13, three on 8 and five on 6. The higher of one die each goes first.',
        bullets: [
          { term: 'Match', text: 'One game, or games until somebody has 3, 5 or 7 points.' },
          { term: 'Doubling cube', text: 'Before you roll, offer to double what the game is worth. The other player takes it, or drops and loses the game.' },
        ],
      },
      {
        id: 'turn-phases',
        label: 'Turn Phases',
        summary: 'Your dice are rolled as your turn starts. Move one checker for each number, or one for both.',
        steps: ['A checker on the bar comes in first.', 'Land on any point the other player doesn’t hold with two or more. A checker alone there is hit and goes to the bar.', 'Once all 15 are on points 1 to 6, your dice take them off.'],
        footnote: 'A double is played four times. Play as many numbers as you can, and the larger if you can play either but not both.',
      },
      { id: 'actions', label: 'Actions', summary: 'Move your checkers, then confirm the turn once. Drag one back, or choose a die you have played, to take a step back.' },
      {
        id: 'win-conditions',
        label: 'Win Conditions',
        badge: 'Core',
        summary: 'The first to take off all 15 wins. It counts double, a gammon, if the other has taken off none, and three times if they also have a checker on the bar or in your home.',
        bullets: [{ term: 'First to a number of points', text: 'The first game after somebody comes within a point of winning has no cube.' }],
      },
    ],
  },
  spades: {
    gameId: 'spades',
    title: 'Spades',
    seats: '4 players, two pairs',
    listed: false,
    sections: [
      { id: 'overview', label: 'Overview', badge: '4P', summary: 'Partners bid how many tricks they will take, then try to take that many. Spades are always trumps.' },
      { id: 'roles-setup', label: 'Roles & Setup', summary: 'Partners sit across from each other. Each hand deals 13 cards to every player.' },
      {
        id: 'turn-phases',
        label: 'Turn Phases',
        summary: 'Bid once each, play 13 tricks, then score.',
        steps: ['Bid from 1 to 13 tricks, or nil for none. The player to the dealer’s left bids first and leads first.', 'Follow the suit led if you can. The highest spade takes the trick, or the highest card of the suit led.', 'Add the partners’ bids and score them together.'],
        footnote: 'Spades cannot lead until one has been played to another suit.',
      },
      { id: 'actions', label: 'Actions', summary: 'Bid, or play one legal card on your turn.' },
      {
        id: 'win-conditions',
        label: 'Win Conditions',
        badge: 'Core',
        summary: 'First pair to 500 wins. A pair at −500 loses.',
        bullets: [
          { term: 'Bid made', text: '10 for each trick bid, and 1 for each trick over it, a bag.' },
          { term: 'Bid missed', text: 'Lose 10 for each trick bid.' },
          { term: 'Nil', text: '100 for taking no trick, or −100 for taking any.' },
          { term: 'Bags', text: 'Every tenth bag costs 100.' },
        ],
      },
    ],
  },
  'oh-hell': {
    gameId: 'oh-hell',
    title: 'Oh Hell',
    seats: '3 to 7 players',
    listed: false,
    sections: [
      { id: 'overview', label: 'Overview', badge: '3–7P', summary: 'Say how many tricks you will take, then take exactly that many.' },
      { id: 'roles-setup', label: 'Roles & Setup', summary: 'Everyone plays alone. The number of cards dealt changes each hand, and one card is turned up to name trumps.' },
      {
        id: 'turn-phases',
        label: 'Turn Phases',
        summary: 'Deal, bid once each, play every trick, then score.',
        steps: ['Bid from 0 to the number of cards you hold. The player to the dealer’s left bids first and leads first.', 'Follow the suit led if you can. The highest trump takes the trick, or the highest card of the suit led.', 'Score each player’s tricks against their own bid.'],
        footnote: 'The dealer may not bid what would make the bids add up to the number of tricks, unless the table turns that off.',
      },
      { id: 'actions', label: 'Actions', summary: 'Bid, or play one legal card on your turn.' },
      {
        id: 'win-conditions',
        label: 'Win Conditions',
        badge: 'Core',
        summary: 'The most points after the last hand wins. Players level at the top share the win.',
        bullets: [
          { term: 'Bid exactly', text: '10, plus your bid.' },
          { term: 'Bid missed', text: 'Nothing. A table may instead give 1 for each trick taken, or take 1 for each trick over or under.' },
        ],
      },
    ],
  },
  bridge: {
    gameId: 'bridge',
    title: 'Bridge',
    seats: '4 players',
    listed: false,
    sections: [
      { id: 'overview', label: 'Overview', badge: '4P', summary: 'Bid with your partner for a number of tricks, then take them.' },
      { id: 'roles-setup', label: 'Roles & Setup', summary: 'Partners sit across from each other. Everyone gets 13 cards. Vulnerable pairs win and lose more.' },
      {
        id: 'turn-phases',
        label: 'Turn Phases',
        summary: 'Bid, play thirteen tricks, score, then look over the hand.',
        steps: [
          'From the dealer, call in turn: a higher bid, pass, double or redouble. Three passes after a bid end the auction.',
          'Whoever of the winning pair first named the suit is declarer. The player to their left leads.',
          'Declarer’s partner lays their hand open. It is dummy, and declarer plays its cards.',
          'Follow the suit led if you can. The highest trump takes the trick, or the highest card of the suit led.',
        ],
        footnote: 'All four hands are laid open after the last trick. The next is dealt when everyone has gone on.',
      },
      {
        id: 'actions',
        label: 'Actions',
        summary: 'Call, or play one legal card. Declarer plays for dummy too.',
        bullets: [
          { term: 'A bid', text: 'Six tricks and its number more. From low to high: clubs, diamonds, hearts, spades, no trumps.' },
          { term: 'What bids mean', text: 'The table shows what each call means in the system the bots play. Bid as you like, but a bot partner reads your bids by it.' },
          { term: 'Points', text: 'Ace 4, king 3, queen 2, jack 1. Open with about 12. About 25 between you are enough for a game.' },
          { term: 'Your first bid', text: '1♥ or 1♠ with five cards or more, 1NT with 15 to 17 points and an even hand, 1♣ or 1♦ with the rest.' },
        ],
      },
      {
        id: 'win-conditions',
        label: 'Win Conditions',
        badge: 'Core',
        summary: 'The pair with more points at the end wins.',
        bullets: [
          { term: 'Tricks bid and made', text: '20 each in clubs or diamonds, 30 in hearts or spades. No trumps: 40, then 30 each.' },
          { term: 'Under 100', text: '50 more.' },
          { term: '100 or more, a game', text: '300 more, or 500 vulnerable.' },
          { term: 'Slams', text: 'Six bid and made: 500 more, or 750 vulnerable. Seven: 1,000, or 1,500.' },
          { term: 'Each trick short', text: '50 to the other pair, or 100 when you are vulnerable. Doubled costs far more.' },
          { term: 'Rubber', text: 'A table may play this instead: 100 below the line is a game, and two games win 500 or 700.' },
        ],
      },
    ],
  },
  cribbage: {
    gameId: 'cribbage',
    title: 'Cribbage',
    seats: '2 to 4 players',
    listed: false,
    sections: [
      { id: 'overview', label: 'Overview', badge: '2–4P', summary: 'Score with fifteens, pairs, runs and flushes, and race your pegs to 121.' },
      { id: 'roles-setup', label: 'Roles & Setup', summary: 'Two players get six cards and throw two to the dealer’s crib. Three or four get five and throw one. Four play in pairs, across from each other.' },
      {
        id: 'turn-phases',
        label: 'Turn Phases',
        summary: 'Throw to the crib, play to 31, then count.',
        steps: ['Everyone throws to the crib at once, then the starter is turned. A jack gives the dealer 2.', 'Take turns to add a card to the count, never past 31.', 'Count each hand with the starter, from the dealer’s left. The dealer counts last, then the crib.'],
      },
      {
        id: 'actions',
        label: 'Actions',
        summary: 'Points in play and in the count.',
        bullets: [
          { term: 'In play', text: '15 or 31 for 2, a pair for 2, three of a kind for 6, four for 12, a run for 1 a card, and the last card for 1.' },
          { term: 'In the count', text: 'Each fifteen for 2, pairs and runs as in play, a flush for 4 or 5, and the jack of the starter’s suit for 1.' },
          { term: 'Muggins', text: 'At a table set to Muggins, you say what your own hand is worth, and others may take what you miss.' },
        ],
      },
      { id: 'win-conditions', label: 'Win Conditions', badge: 'Core', summary: 'The first side to 121 wins at once.' },
    ],
  },
  'gin-rummy': {
    gameId: 'gin-rummy',
    title: 'Gin rummy',
    seats: '2 players',
    listed: false,
    sections: [
      { id: 'overview', label: 'Overview', badge: '2P', summary: 'Build sets and runs in secret, then knock before your rival does. The first to 100 wins.' },
      { id: 'roles-setup', label: 'Roles & Setup', summary: 'You each get ten cards. One card is turned up beside the stock, and the player who didn’t deal may take it first.' },
      {
        id: 'turn-phases',
        label: 'Turn Phases',
        summary: 'Take a card, then discard one.',
        steps: ['Take the top discard, or draw from the stock.', 'Discard a card. It can’t be the one you just took from the discards.', 'If your loose cards come to 10 or less, you may knock with your discard instead.', 'After a knock the other player may lay loose cards off on the knocker’s melds.'],
        footnote: 'If two cards are left in the stock and nobody has knocked, nobody scores.',
      },
      {
        id: 'actions',
        label: 'Actions',
        summary: 'Melds, deadwood and what a hand is worth.',
        bullets: [
          { term: 'Melds', text: 'Three or four cards of a rank, or three or more of a suit in a row. Aces are low.' },
          { term: 'Deadwood', text: 'Cards in no meld. Aces count 1, court cards 10, and the rest their number.' },
          { term: 'Knock', text: 'You score the difference in deadwood. If the other player has as little as you or less, they score the difference and 25 more.' },
          { term: 'Gin', text: 'No deadwood at all: 25 more, and nothing can be laid off.' },
        ],
      },
      { id: 'win-conditions', label: 'Win Conditions', badge: 'Core', summary: 'The first player to 100 points wins.' },
    ],
  },
  'loaded-words': {
    gameId: 'loaded-words',
    title: 'Loaded Words',
    seats: '4–10 players',
    listed: false,
    sections: [
      { id: 'overview', label: 'Overview', badge: '4–10P', summary: 'Two teams race to find secret words. Your weigher knows yours, and the other team chooses half of every clue.' },
      { id: 'roles-setup', label: 'Roles & Setup', summary: 'Nine words lie on the table. Each team has a tray of six words only it can see, and a secret word from the table that only its weigher knows.' },
      {
        id: 'turn-phases',
        label: 'Turn Phases',
        summary: 'Both teams play every step at the same time.',
        steps: ['Load: one player on each team puts a tray word on the other team’s scales.', 'Weigh: each weigher adds a word from their own tray, then tips the scales to the word their secret has more to do with.', 'Name: everyone else names a word on the table. The most named is the team’s, and the loader’s settles a tie.'],
        footnote: 'After three wrong names the secret is shown, nobody scores, and the scales pass on.',
      },
      {
        id: 'actions',
        label: 'Actions',
        summary: 'Load, weigh or name, one job each round.',
        bullets: [{ term: 'Weigher', text: 'Say nothing about the word. A word on the scales can’t be taken back.' }],
      },
      { id: 'win-conditions', label: 'Win Conditions', badge: 'Core', summary: 'A right name scores 3 points after one weighing, 2 after two and 1 after three. The first team to 15 wins once the round is finished. If both pass 15 the higher score wins, and level scores play on.' },
    ],
  },
  millrace: {
    gameId: 'millrace',
    title: 'Millrace',
    seats: '1–4 players, together',
    listed: false,
    sections: [
      { id: 'overview', label: 'Overview', badge: '1–4P', summary: 'Fill every mill’s order before the valley floods. Everyone sees the rain on your cards, and only you see the gates they open.' },
      { id: 'roles-setup', label: 'Roles & Setup', summary: 'Three to five ponds step down a hill, each with a gate and a mill. One player lays 3 cards a round, two lay 2 each, and three or four lay 1 each. With one or three players the wind lays one too.' },
      {
        id: 'turn-phases',
        label: 'Turn Phases',
        summary: 'Everyone lays, then the cards turn over together.',
        steps: ['All the rain falls on the ponds.', 'Gates open from the top of the hill down. Water runs into the next pond, and can pass that gate too.', 'Each drop above a bank costs a sandbag.'],
        footnote: 'A mill fills one order a round: 4+ is 4 or more through its gate, and =4 is exactly 4.',
      },
      {
        id: 'actions',
        label: 'Actions',
        summary: 'Lay a card, or light a lantern first. A card can’t be taken back.',
        bullets: [
          { term: 'Open a gate', text: 'Its rain falls and its gate opens. Cards for the same gate add up.' },
          { term: 'Fill a sandbag', text: 'Its rain still falls, but its gate stays shut. There is room for 6.' },
          { term: 'Light a lantern', text: 'Show everyone one card in your hand.' },
          { term: 'Talking', text: 'Talk about anything but the faces of your cards.' },
        ],
      },
      { id: 'win-conditions', label: 'Win Conditions', badge: 'Core', summary: 'You all win when every order is filled. You all lose when a flood finds no sandbags left, or a mill has more orders left than there are rounds. There are nine rounds, and every deal can be won.' },
    ],
  },
  euchre: {
    gameId: 'euchre',
    title: 'Euchre',
    seats: '4 players, two pairs',
    listed: false,
    sections: [
      { id: 'overview', label: 'Overview', badge: '4P', summary: 'Call the trump suit, then take at least three of the five tricks with your partner.' },
      { id: 'roles-setup', label: 'Roles & Setup', summary: 'Partners sit across from each other. Each hand deals five cards to every player from a pack of 24, nine to ace, and turns one up.' },
      {
        id: 'turn-phases',
        label: 'Turn Phases',
        summary: 'Call trumps, play five tricks, then score.',
        steps: [
          'From the dealer’s left, order the turned card up to make its suit trumps, or pass. The dealer takes the card and lays one away.',
          'If all four pass, each may name another suit or pass. If all pass again, the next player deals.',
          'The player to the dealer’s left leads. Follow the suit led if you can. The highest trump takes the trick, or the highest card of the suit led.',
        ],
      },
      {
        id: 'actions',
        label: 'Actions',
        summary: 'Call, or play one legal card on your turn.',
        bullets: [
          { term: 'Right bower', text: 'The jack of trumps is the highest card.' },
          { term: 'Left bower', text: 'The other jack of that colour is second highest. It is a trump, not a card of its printed suit.' },
          { term: 'Going alone', text: 'Whoever calls trumps may play without their partner, who sits the hand out.' },
        ],
      },
      {
        id: 'win-conditions',
        label: 'Win Conditions',
        badge: 'Core',
        summary: 'First pair to 10 wins, or to 5 or 7 if the table says so.',
        bullets: [
          { term: 'Three or four tricks', text: '1 for the pair that called trumps.' },
          { term: 'All five', text: '2, or 4 for a player going alone.' },
          { term: 'Euchred', text: 'If the callers take fewer than three, the other pair scores 2.' },
        ],
      },
    ],
  },
  'five-hundred': {
    gameId: 'five-hundred',
    title: '500',
    seats: '3–4 players',
    listed: false,
    sections: [
      { id: 'overview', label: 'Overview', badge: '3–4P', summary: 'Bid how many of the ten tricks your side will take, then take them.' },
      { id: 'roles-setup', label: 'Roles & Setup', summary: 'Four play in pairs, who sit across from each other. Three play for themselves. Everyone gets ten cards, and three go face down in the kitty.' },
      {
        id: 'turn-phases',
        label: 'Turn Phases',
        summary: 'Bid, take the kitty, play ten tricks, then score.',
        steps: [
          'From the dealer’s left, bid higher than the last bid or pass. A pass puts you out of the bidding. If everyone passes, the next player deals.',
          'The highest bidder takes the kitty and lays three cards away.',
          'The bidder leads. Follow the suit led if you can. The highest trump takes the trick, or the highest card of the suit led.',
        ],
      },
      {
        id: 'actions',
        label: 'Actions',
        summary: 'Bid, lay cards away, or play one legal card on your turn.',
        bullets: [
          { term: 'Trumps', text: 'The joker is highest, then the jack of trumps, then the other jack of that colour.' },
          { term: 'Joker without trumps', text: 'A bidder who holds it may give it a suit before the first lead. Otherwise it wins any trick, but you can play it only when you can’t follow suit.' },
          { term: 'Leading the joker', text: 'Without trumps or a suit of its own, lead it as a suit nobody has led, or as your last card.' },
          { term: 'Misère', text: 'Promise to take no tricks, over a bid of seven. In pairs your partner sits out.' },
          { term: 'Open misère', text: 'The same, with your hand face up after the first trick. It beats every bid up to ten diamonds.' },
        ],
      },
      {
        id: 'win-conditions',
        label: 'Win Conditions',
        badge: 'Core',
        summary: 'Make a bid that brings you to 500. Fall to −500 and you lose.',
        bullets: [
          { term: 'Six spades', text: '40. Clubs, diamonds, hearts and no trumps each add 20 more, and each extra trick adds 100.' },
          { term: 'Misère', text: '250, or 500 when open.' },
          { term: 'Bid made', text: 'Score its value. All ten tricks score at least 250.' },
          { term: 'Bid failed', text: 'Lose its value.' },
          { term: 'Other sides', text: '10 for each trick they take, and nothing in a misère.' },
        ],
      },
    ],
  },
  dominoes: {
    gameId: 'dominoes',
    title: 'Dominoes',
    seats: '2 to 4 players, or two pairs',
    listed: false,
    sections: [
      { id: 'overview', label: 'Overview', badge: '2–4P', summary: 'Match the ends of the line, and be the first to play all your tiles.' },
      { id: 'roles-setup', label: 'Roles & Setup', summary: 'Two players take seven tiles each, and three or four take five. Partners take seven. The rest are the boneyard. With a double nine set everyone takes more.' },
      {
        id: 'turn-phases',
        label: 'Turn Phases',
        summary: 'Join one tile to the line, or draw.',
        steps: [
          'The highest double begins the first hand. After that, whoever went out begins with any tile.',
          'Join a tile to either end, so that the numbers that touch are the same. If one fits, you must play.',
          'If none fits, draw until one does. The last two tiles stay in the boneyard, and then you pass.',
        ],
      },
      {
        id: 'actions',
        label: 'Actions',
        summary: 'Play, draw or pass.',
        bullets: [
          { term: 'Block', text: 'Nobody draws. Pass if nothing fits.' },
          { term: 'Fives', text: 'When the two ends add up to a multiple of five, score that many at once. A double at an end counts both halves.' },
          { term: 'Partners', text: 'You may not tell your partner what you hold.' },
        ],
      },
      {
        id: 'win-conditions',
        label: 'Win Conditions',
        badge: 'Core',
        summary: 'First to 100 wins, or to the total the table chose.',
        bullets: [
          { term: 'Going out', text: 'Score the pips left in the other hands. In pairs, your partner’s don’t count.' },
          { term: 'Blocked', text: 'If nobody can go on, the fewest pips score what the others hold, less their own. If two are level, nobody scores.' },
          { term: 'In Fives', text: 'Points at the end of a hand are rounded to the nearest five.' },
        ],
      },
    ],
  },
  terraces: {
    gameId: 'terraces',
    title: 'Terraces',
    seats: '2–4 players',
    sections: [
      {
        id: 'overview',
        label: 'Overview',
        badge: '2–4P',
        summary: 'Build connected garden beds on a shared terrace grid using a bag of herb, bloom, vine, and pond tiles.',
      },
      {
        id: 'roles-setup',
        label: 'Roles & Setup',
        summary: 'Played with 2–4 players on an empty grid and a shuffled bag, with equal numbers of herb, bloom, vine, and pond.',
        bullets: [
          { term: 'Length', text: 'Standard is 6×6 with a 40-tile bag, Short 5×5 with 28 tiles, and Long 7×7 with 56.' },
          { term: 'Starting hand', text: 'Each player draws 2 tiles and keeps them hidden from everyone else.' },
          { term: 'Tile bag', text: 'Remaining tiles stay hidden in the bag and are drawn one at a time at the end of each turn.' },
        ],
      },
      {
        id: 'turn-phases',
        label: 'Turn Phases',
        summary: 'Each turn has two steps: place a tile, then draw a replacement.',
        steps: [
          'Place one hidden tile on an empty square. The first tile of the game can go anywhere; after that, it must touch an existing tile along a side (corners do not count). Score 1 point for every tile in the connected same-kind bed you joined, including the tile you placed.',
          'Draw 1 tile from the bag to end your turn. If the bag is empty, your turn still ends without drawing a new tile.',
        ],
        footnote: 'You may undo a placement until you draw, but not the draw itself once a new hidden tile is revealed.',
      },
      {
        id: 'actions',
        label: 'Actions',
        summary: 'On your turn, place one tile from your hand, then draw a replacement tile.',
        bullets: [
          { term: 'Place', text: 'Choose one of your 2 hidden tiles and place it on a legal empty square to score its connected same-kind bed.' },
          { term: 'Draw', text: 'Take the top tile from the bag into your hand (or end your turn when the bag is empty).' },
          { term: 'Undo', text: 'Take back your placement at any point before drawing a new tile.' },
        ],
      },
      {
        id: 'win-conditions',
        label: 'Win Conditions',
        badge: 'Core',
        summary: 'Ends when the board is full or no player holds a tile. Highest score wins; ties share the win.',
      },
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
