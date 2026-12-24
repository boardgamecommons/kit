// Multi-resource pools and player-to-player trade offers: plain-JSON values and pure functions.
import type { SeatId } from '@boardgamecommons/core';

export type ResourcePool = { [resource: string]: number };

export const resources = {
  create: (keys: readonly string[] = [], initial = 0): ResourcePool =>
    Object.fromEntries(keys.map((k) => [k, initial])),

  add: (pool: ResourcePool, delta: ResourcePool): ResourcePool => {
    const out: ResourcePool = { ...pool };
    for (const [k, v] of Object.entries(delta)) out[k] = (out[k] ?? 0) + v;
    return out;
  },

  canAfford: (pool: ResourcePool, cost: ResourcePool): boolean =>
    Object.entries(cost).every(([k, v]) => v >= 0 && (pool[k] ?? 0) >= v),

  sub: (pool: ResourcePool, cost: ResourcePool): ResourcePool => {
    if (!resources.canAfford(pool, cost)) throw new Error('insufficient resources');
    const out: ResourcePool = { ...pool };
    for (const [k, v] of Object.entries(cost)) {
      if (v > 0) out[k] = (out[k] ?? 0) - v;
    }
    return out;
  },

  total: (pool: ResourcePool): number =>
    Object.values(pool).reduce((sum, n) => sum + n, 0),

  nonEmpty: (pool: ResourcePool): boolean =>
    Object.values(pool).some((n) => n > 0),
};

export type TradeOffer = {
  id: string;
  from: SeatId;
  /** Specific target seat, or null for an open offer to anyone else. */
  to: SeatId | null;
  give: ResourcePool;
  want: ResourcePool;
  declined: SeatId[];
};

export const trade = {
  create: (
    id: string,
    from: SeatId,
    give: ResourcePool,
    want: ResourcePool,
    to: SeatId | null = null,
  ): TradeOffer => {
    if (!resources.nonEmpty(give) || !resources.nonEmpty(want)) {
      throw new Error('a trade offer must give and want at least one resource');
    }
    return { id, from, to, give: { ...give }, want: { ...want }, declined: [] };
  },

  canAccept: (
    offer: TradeOffer,
    seat: SeatId,
    pools: Record<SeatId, ResourcePool>,
  ): boolean => {
    if (seat === offer.from) return false;
    if (offer.to !== null && offer.to !== seat) return false;
    if (offer.declined.includes(seat)) return false;
    const proposer = pools[offer.from];
    const responder = pools[seat];
    if (!proposer || !responder) return false;
    return resources.canAfford(proposer, offer.give) && resources.canAfford(responder, offer.want);
  },

  decline: (offer: TradeOffer, seat: SeatId): TradeOffer =>
    offer.declined.includes(seat) ? offer : { ...offer, declined: [...offer.declined, seat] },

  settle: (
    offer: TradeOffer,
    accepter: SeatId,
    pools: Record<SeatId, ResourcePool>,
  ): Record<SeatId, ResourcePool> => {
    if (!trade.canAccept(offer, accepter, pools)) throw new Error('trade cannot be settled');
    return {
      ...pools,
      [offer.from]: resources.add(resources.sub(pools[offer.from], offer.give), offer.want),
      [accepter]: resources.add(resources.sub(pools[accepter], offer.want), offer.give),
    };
  },
};
