/// <reference path="./assets.d.ts" />
// @boardgamecommons/presentation: the shared table UI every Kit game's frame is built on (ADR 0005, ticket 60). One
// semantic Scene, drawn by the PixiJS stage (loaded on demand), the Compatibility renderer and the accessibility mirror.
// To change a file for one game, copy it into the game and import the copy; there is no eject command.
export * from './table.tsx';
export * from './live-announcer.ts';
export * from './scene.ts';
export * from './quality.ts';
export { play } from './sound.ts';
export type { Drag } from './mirror.tsx';
export type { Draw, DrawContext } from './pixi-stage.tsx';
