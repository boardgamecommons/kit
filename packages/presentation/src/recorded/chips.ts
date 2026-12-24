// Recorded sounds, listed with their sources in CREDITS.md. A game asks for them with `recorded`.
import type { Recorded } from '../feel.ts';
import lift from './chip-lift.wav';
import land1 from './chip-land-1.wav';
import land2 from './chip-land-2.wav';
import land3 from './chip-land-3.wav';
import gather from './chip-gather.wav';

export default { lift: [lift], land: [land1, land2, land3], gather: [gather] } satisfies Recorded;
