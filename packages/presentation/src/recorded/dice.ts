// Recorded sounds, listed with their sources in CREDITS.md. A game asks for them with `recorded`.
import type { Recorded } from '../feel.ts';
import roll from './dice-roll.wav';

export default { roll: [roll] } satisfies Recorded;
