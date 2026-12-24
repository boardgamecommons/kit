// Shared browser security headers for the web shell across the Reference host and the hosted host.
export interface ShellSecurityHeaderOptions {
  scriptNonce?: string;
}

function normalizeFramesOrigin(framesOrigin?: string): string {
  if (!framesOrigin) return "'none'";
  try {
    return new URL(framesOrigin).origin;
  } catch {
    return framesOrigin;
  }
}

export function shellSecurityHeaders(framesOrigin?: string, opts: ShellSecurityHeaderOptions = {}): Record<string, string> {
  const frameSrc = normalizeFramesOrigin(framesOrigin);
  // A table on this device fetches its game's files from the frame origin, and runs the rules in a worker made from a blob.
  const gameFiles = frameSrc === "'none'" ? '' : ` ${frameSrc}`;
  const scriptSrc = opts.scriptNonce ? `'self' 'nonce-${opts.scriptNonce}'` : "'self'";
  return {
    'content-security-policy':
      `default-src 'self'; script-src ${scriptSrc}; style-src 'self' 'unsafe-inline'; img-src 'self' data: blob:; connect-src 'self' ws: wss:${gameFiles}; worker-src 'self' blob:; frame-src ${frameSrc}; frame-ancestors 'none'; base-uri 'self'; object-src 'none'`,
    'x-frame-options': 'DENY',
    'x-content-type-options': 'nosniff',
    'referrer-policy': 'no-referrer',
  };
}

/**
 * For /voice/worker.js alone. A worker follows its own file's policy, not the page's, so the character voices can compile their engine
 * while the page and every game frame still can't. It can reach this address and nothing else.
 */
export function voiceWorkerHeaders(): Record<string, string> {
  return {
    'content-security-policy': "default-src 'none'; script-src 'self' 'wasm-unsafe-eval'; connect-src 'self'",
    'x-content-type-options': 'nosniff',
    'referrer-policy': 'no-referrer',
  };
}
