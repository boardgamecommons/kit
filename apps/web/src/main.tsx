// The standalone shell page the Reference host and a hosted host serve: <Shell /> on this origin. Its install layer
// (manifest, icon, theme-color) comes from build.ts and belongs to the standalone host, not to the shell package
// (ticket 68), so a Platform that mounts <Shell /> keeps its own.
import * as react from 'react';
import { createRoot } from 'react-dom/client';
import * as jsx from 'react/jsx-runtime';
import type { ShellAccount } from './account.tsx';
import { OwnPage } from './own-page.ts';
import { Shell } from './shell.tsx';

// For voice-kit.js, which build.ts makes a file of its own: two copies of React on one page don't work.
Object.assign(globalThis, { bgcPage: { react, 'react/jsx-runtime': jsx } });

declare const __BGC_TEST_HOOKS__: boolean | undefined;
/** This host has no accounts, so a test stands in for the platform that would say who is signed in. */
const account = typeof __BGC_TEST_HOOKS__ !== 'undefined' && __BGC_TEST_HOOKS__ ? (window as { __bgcAccount?: ShellAccount }).__bgcAccount : undefined;

createRoot(document.getElementById('root')!).render(<OwnPage value><Shell account={account} localPlay={new URLSearchParams(location.search).has('local')} /></OwnPage>);
