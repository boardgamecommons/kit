// Hearts, except seat s0's view peeks at s1's hand, and secretsFor leaves s1's hand out for s0 only, so a fuzzer
// that trusts the game's own secretsFor sees nothing wrong.
import type { Game } from '@boardgamecommons/core';
import hearts from '../../../../packages/games/hearts/src/index.ts';

const base = hearts as unknown as Game;
const game: Game = {
  ...base,
  id: 'leaky-liar',
  name: 'Leaky liar fixture',
  projectView: (st: any, seat) => ({ ...(base.projectView(st, seat) as object), peek: seat === 's0' ? st.zones['hand:s1'] : [] }),
  secretsFor: (st: any, viewer) => st.seats.filter((s: string) => s !== viewer && !(viewer === 's0' && s === 's1')).flatMap((s: string) => st.zones[`hand:${s}`]),
};

export default game;
