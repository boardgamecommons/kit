// The standalone shell page the Reference host and a hosted host serve: <Shell /> on this origin. Its install layer
// (manifest, icon, theme-color) comes from build.ts and belongs to the standalone host, not to the shell package
// (ticket 68), so a Platform that mounts <Shell /> keeps its own.
import { createRoot } from 'react-dom/client';
import type { ShellAccount } from './account.tsx';
import { Shell } from './shell.tsx';

declare const __BGC_TEST_HOOKS__: boolean | undefined;
/** This host has no accounts, so a test stands in for the platform that would say who is signed in. */
const account = typeof __BGC_TEST_HOOKS__ !== 'undefined' && __BGC_TEST_HOOKS__ ? (window as { __bgcAccount?: ShellAccount }).__bgcAccount : undefined;

createRoot(document.getElementById('root')!).render(<Shell account={account} localPlay={new URLSearchParams(location.search).has('local')} />);
