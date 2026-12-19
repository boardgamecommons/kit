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
  const scriptSrc = opts.scriptNonce ? `'self' 'nonce-${opts.scriptNonce}'` : "'self'";
  return {
    'content-security-policy':
      `default-src 'self'; script-src ${scriptSrc}; style-src 'self' 'unsafe-inline'; img-src 'self' data: blob:; connect-src 'self' ws: wss:; frame-src ${frameSrc}; frame-ancestors 'none'; base-uri 'self'; object-src 'none'`,
    'x-frame-options': 'DENY',
    'x-content-type-options': 'nosniff',
    'referrer-policy': 'no-referrer',
  };
}
