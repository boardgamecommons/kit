// Pictures of chessmen in ivory and ebony, all at one scale and from one side, for `chessman`. Sources are in CREDITS.md.
import whiteKing from './king-white.webp';
import whiteQueen from './queen-white.webp';
import whiteRook from './rook-white.webp';
import whiteBishop from './bishop-white.webp';
import whiteKnight from './knight-white.webp';
import whitePawn from './pawn-white.webp';
import blackKing from './king-black.webp';
import blackQueen from './queen-black.webp';
import blackRook from './rook-black.webp';
import blackBishop from './bishop-black.webp';
import blackKnight from './knight-black.webp';
import blackPawn from './pawn-black.webp';
import type { Pictures } from '../men.ts';

export const chessmen: Pictures<'king' | 'queen' | 'rook' | 'bishop' | 'knight' | 'pawn'> = {
  white: { king: whiteKing, queen: whiteQueen, rook: whiteRook, bishop: whiteBishop, knight: whiteKnight, pawn: whitePawn },
  black: { king: blackKing, queen: blackQueen, rook: blackRook, bishop: blackBishop, knight: blackKnight, pawn: blackPawn },
};
