// Recorded sounds, listed with their sources in CREDITS.md. A game asks for them with `recorded`.
import type { Recorded } from '../feel.ts';
import lift from './card-lift.wav';
import land1 from './card-land-1.wav';
import land2 from './card-land-2.wav';
import land3 from './card-land-3.wav';
import gather from './card-gather.wav';

export default { lift: [lift], land: [land1, land2, land3], gather: [gather] } satisfies Recorded;
