// Whether this table has voice notes, and the code for them once it does. A table without them loads nothing.
import { useEffect, useState } from 'react';

export type VoiceKit = typeof import('./voice-kit.ts');

/** `offered` is null while the room hasn't said, as when it is reconnecting: what was there stays, and so does a recording under way. */
export function useVoiceKit(offered: boolean | null): VoiceKit | null {
  const [kit, setKit] = useState<VoiceKit | null>(null);
  const [on, setOn] = useState(false);
  useEffect(() => {
    if (offered !== null) setOn(offered);
  }, [offered]);
  useEffect(() => {
    if (!on || kit) return;
    let gone = false;
    import('./voice-kit.ts').then((m) => { if (!gone) setKit(m); }, () => {}); // without it the table still plays, and notes show their words
    return () => void (gone = true);
  }, [on, kit]);
  return on ? kit : null;
}
