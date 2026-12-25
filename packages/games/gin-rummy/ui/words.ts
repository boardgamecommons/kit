// Words the table, the Move Log and the story share.
export const plural = (n: number, one: string): string => `${n} ${one}${n === 1 ? '' : 's'}`;
export const whose = (name: string): string => (name === 'You' ? 'your' : `${name}’s`);
