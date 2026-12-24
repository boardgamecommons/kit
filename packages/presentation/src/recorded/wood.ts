// Recorded sounds, listed with their sources in CREDITS.md. A game asks for them with `recorded`.
import type { Recorded } from '../feel.ts';
import land1 from './wood-land-1.wav';
import land2 from './wood-land-2.wav';
import land3 from './wood-land-3.wav';

export default { land: [land1, land2, land3] } satisfies Recorded;
