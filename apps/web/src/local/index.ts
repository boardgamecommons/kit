// Tables on this device (ticket 118): what a host page needs besides <Shell localPlay />.
export { deleteLocalTable, isLocal as isLocalTable, localApi, startLocalTable, type LocalStart } from './room.ts';
export { isGameKept, keepGame, warmGame } from './games.ts';
