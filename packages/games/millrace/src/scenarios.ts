// The ten valleys and the five levels.
import type { Valley } from './valley.ts';

export type Scenario = Valley & {
  name: string;
  /** What is new about it, as the table says it. */
  note: string;
  start: number[];
  /** How many orders in ten are for an exact amount. */
  exact?: number;
  lanterns?: number;
  /** Leans the deck towards light rain (below 0) or heavy. */
  sky?: number;
  /** Orders above or below the level's, to keep the valleys about as hard as each other. */
  more?: number;
};

export const SCENARIOS: Scenario[] = [
  { name: 'First Rain', note: 'Three mills', banks: [5, 5, 5], start: [2, 1, 1], more: -1 },
  { name: 'Four Wheels', note: 'Four mills', banks: [5, 5, 5, 5], start: [2, 1, 1, 0] },
  { name: 'The Low Bank', note: 'Birch’s bank is low', banks: [6, 3, 5, 5], start: [2, 1, 1, 1] },
  { name: 'Below the Village', note: 'The village floods above 5', banks: [5, 5, 5, 5], start: [2, 1, 1, 0], village: 5 },
  { name: 'Fine Flour', note: 'Some orders are exact', banks: [5, 5, 5, 5], start: [2, 2, 1, 1], exact: 2, more: -1 },
  { name: 'The Leak', note: 'Cedar leaks a drop a round', banks: [5, 5, 6, 5], start: [2, 2, 2, 1], leak: 2 },
  { name: 'One Shaft', note: 'Birch and Damson turn together', banks: [5, 5, 5, 5], start: [2, 2, 1, 1], shaft: [1, 3], more: -1 },
  { name: 'New Moon', note: 'No lanterns', banks: [5, 5, 5, 5], start: [2, 1, 1, 1], lanterns: 0 },
  { name: 'The Rusted Gate', note: 'Cedar’s gate stops at 3', banks: [5, 5, 6, 5], start: [2, 1, 1, 1], jam: { gate: 2, most: 3 }, more: 2 },
  { name: 'The Long Storm', note: 'Five mills and heavy rain', banks: [6, 6, 6, 6, 6], start: [2, 1, 1, 1, 0], sky: 1, exact: 1 },
];

export type Level = { orders: number; bags: number; lanterns: number; /** How much easier an order is than the line that proves the deal. */ slack: number };
export const LEVELS: Level[] = [
  { orders: 10, bags: 4, lanterns: 4, slack: 1 },
  { orders: 12, bags: 4, lanterns: 3, slack: 1 },
  { orders: 13, bags: 3, lanterns: 3, slack: 1 },
  { orders: 13, bags: 3, lanterns: 2, slack: 0 },
  { orders: 15, bags: 1, lanterns: 2, slack: 0 },
];

/** Fewer players keep fewer secrets from each other, so they are asked for more. */
const FEWER: Record<number, number> = { 1: 3, 2: 2, 3: 0, 4: 0 };
export const ordersFor = (sc: Scenario, level: Level, seats: number): number => level.orders + FEWER[seats] + (sc.more ?? 0);
