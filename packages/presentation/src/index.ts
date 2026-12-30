/// <reference path="./assets.d.ts" />
// @boardgamecommons/presentation: the shared table UI every Kit game's frame is built on (ADR 0005, ticket 60). One
// semantic Scene, drawn by the PixiJS stage (loaded on demand), the Compatibility renderer and the accessibility mirror.
// To change a file for one game, copy it into the game and import the copy; there is no eject command.
export * from './table.tsx';
export * from './live-announcer.ts';
export * from './scene.ts';
export * from './quality.ts';
export * from './materials.ts';
export { painted } from './painted.tsx';
export { veneer } from './paint.ts';
export type { Fx, G, Paint, TableArt } from './paint.ts';
export * from './pieces.ts';
export * from './die.ts';
export * from './layout.ts';
export * from './card-table.ts';
export * from './square-board.ts';
export * from './choose.ts';
export * from './shown.ts';
export * from './steps.ts';
export * from './men.ts';
export * from './shogi.ts';
export * from './xiangqi.ts';
export * from './mahjong.ts';
export * from './dominoes.ts';
export * from './chips.ts';
export * from './hands/index.ts';
export { scaleFontSize, useTextScale } from './text-scale.ts';
export type { Finger, Pointer } from './pointer.ts';
export { play } from './sound.ts';
export { perform } from './figures/seats.ts';
export type { ActId, FigureState } from './figures/rig.ts';
export { feel, recorded } from './feel.ts';
export type { Recorded } from './feel.ts';
export { motionOff, motionSpeed, setAnimationSpeed, skipMotion } from './motion-setting.ts';
export type { AnimationSpeed } from './motion-setting.ts';
export type { Moment, Stuff } from './pulses.ts';
export type { Drag } from './hand.ts';
export type { Draw, DrawContext } from './pixi-stage.tsx';
