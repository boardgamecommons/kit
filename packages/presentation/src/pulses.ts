// How long each moment vibrates. Apart from feel.ts, which needs a browser, so node can test it.

/** `lift` a piece leaves the table, `tick` it reaches a place it may go, `land` it is put down, `refuse` it may not go there,
 * `gather` several pieces are swept up, `knock` this player knocks on the table, `their-knock` somebody else does, `their-wave` somebody
 * else waves. `shake` the whole table is shaken, `five` two hands meet, `nudge` somebody reminds this player that it is their turn,
 * `roll` dice tumble and come to rest. `clack` one sliding disc hits another, `post` it bounces off a peg, `sink` it drops into a hole, `ditch`
 * it falls over the edge. */
export type Moment = 'lift' | 'tick' | 'land' | 'refuse' | 'gather' | 'knock' | 'their-knock' | 'their-wave' | 'shake' | 'five' | 'nudge' | 'roll' | 'clack' | 'post' | 'sink' | 'ditch';

/** A knock is two raps, this far apart: as long as the knocking hand takes to come down again (KNOCK_MS in hands/hands.ts). */
export const RAP_MS = 310;

/** What the piece is made of. */
export type Stuff = 'card' | 'stone' | 'tile' | 'wood' | 'chip';

/** Milliseconds on, off, on... One crisp click is 10 to 20 ms; anything longer is a buzz. */
export const PULSES: Record<Moment, number[]> = { lift: [12], tick: [8], land: [20], refuse: [14, 60, 14], gather: [8, 50, 8, 50, 12], knock: [18, RAP_MS - 18, 18], 'their-knock': [10, RAP_MS - 10, 10], 'their-wave': [8], shake: [20, 45, 16, 55, 12, 70, 8], five: [10, 24, 22], nudge: [12, 90, 12], roll: [8, 90, 8, 130, 12], clack: [10], post: [14], sink: [16, 50, 22], ditch: [12, 40, 8] };

/** The pulses for a setting: 'off' has none, 'strong' lengthens each pulse and never the gaps between them. */
export function pulses(m: Moment, setting: string | undefined): number[] | null {
  if (setting === 'off') return null;
  const k = setting === 'strong' ? 1.8 : 1;
  return PULSES[m].map((ms, i) => (i % 2 ? ms : Math.round(ms * k)));
}
