// Pictures of turned draughtsmen in maple and ebony, single and crowned (two high), for `draughtsman`. Sources are in CREDITS.md.
import whiteMan from './man-white.webp';
import whiteCrowned from './crowned-white.webp';
import blackMan from './man-black.webp';
import blackCrowned from './crowned-black.webp';
import type { Pictures } from '../men.ts';

export const draughtsmen: Pictures<'man' | 'crowned'> = {
  white: { man: whiteMan, crowned: whiteCrowned },
  black: { man: blackMan, crowned: blackCrowned },
};
