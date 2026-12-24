// Hearts for two teams, where partners see each other's hands, as the game declares. Each player's log tells their partner what they
// hold too, but it counts one seat round instead of two, so it tells a rival. No view shows it: only the declared audience gives it away.
import type { Game, SeatId } from '@boardgamecommons/core';
import hearts from '@boardgamecommons/game-hearts';
import { teams } from '@boardgamecommons/tabletop';

const base = hearts as unknown as Game;
type State = { seats: SeatId[]; zones: Record<string, string[]> };
const sides = (s: State) => teams.split(s.seats, ['Red', 'Blue']);
const held = (s: State, seat: SeatId) => s.zones[`hand:${seat}`];
const partner = (s: State, seat: SeatId) => teams.side(sides(s), seat).find((x) => x !== seat)!;

const game: Game = {
  ...base,
  id: 'leaky-partners',
  name: 'Leaky partners fixture',
  teams: (s) => sides(s as State),
  projectView: (s, seat) => ({ ...(base.projectView(s, seat) as object), partner: seat === null ? null : held(s as State, partner(s as State, seat)) }),
  secretsFor: (s, seat) => (s as State).seats.filter((x) => x !== seat && (seat === null || x !== partner(s as State, seat))).flatMap((x) => held(s as State, x)),
  secretAudiences: (s) => Object.fromEntries((s as State).seats.flatMap((x) => held(s as State, x).map((card) => [card, teams.side(sides(s as State), x)]))),
  applyMove(s, seat, move, rng) {
    const res = base.applyMove(s, seat, move, rng);
    if (!res.ok) return res;
    const { seats } = s as State;
    const rival = seats[(seats.indexOf(seat) + 1) % seats.length];
    return { ...res, events: [...res.events, { type: 'team.hand', cards: held(res.state as State, seat), visibleTo: [seat, rival] }] };
  },
};

export default game;
