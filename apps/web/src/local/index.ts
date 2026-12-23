// Tables on this device (ticket 118): what a host page needs besides <Shell localPlay />.
export { deleteLocalTable, isLocal as isLocalTable, hasLesson, isLesson, localApi, openLesson, startLocalTable, type LocalStart } from './room.ts';
export { isGameKept, keepGame, warmGame } from './games.ts';
