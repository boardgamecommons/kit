// The standalone shell page the Reference host and a hosted host serve: <Shell /> on this origin. Its install layer
// (manifest, icon, theme-color) comes from build.ts and belongs to the standalone host, not to the shell package
// (ticket 68), so a Platform that mounts <Shell /> keeps its own.
import { createRoot } from 'react-dom/client';
import { Shell } from './shell.tsx';

createRoot(document.getElementById('root')!).render(<Shell localPlay={new URLSearchParams(location.search).has('local')} />);
