// Zero-dependency Web Push (RFC 8292 VAPID ES256 JWT + RFC 8291 aes128gcm payload encryption)
// using the standard Web Crypto API, so it runs identically in Node.js and Cloudflare Workers.
import type { Catalog, PushSubscriptionRow } from './catalog.ts';

export type PushSubscriptionInput = {
  endpoint: string;
  keys: {
    p256dh: string;
    auth: string;
  };
};

/** What a room may send. `seated`: somebody sat down at a table that waits. `started`: its match began, on somebody else's turn. */
const ROOM_ALERTS = ['turn', 'low-time', 'seated', 'started'] as const;
export type RoomAlertKind = (typeof ROOM_ALERTS)[number];
export const isRoomAlert = (kind: unknown): kind is RoomAlertKind => ROOM_ALERTS.includes(kind as RoomAlertKind);
export type PushAlertKind = RoomAlertKind | 'test';

export type PushPayload = {
  kind: PushAlertKind;
  gameName: string;
  tableId: string;
  shortTableId: string;
  url: string;
  remainingText?: string;
};

export type PushSendRequest = {
  endpoint: string;
  headers: Record<string, string>;
  body: Uint8Array;
  payload: PushPayload;
  seat: string;
};

export type PushTransport = (req: PushSendRequest) => Promise<{ status: number }>;

export type VapidConfig = {
  publicKey?: string;
  privateKeyJwk?: JsonWebKey | string;
  subject?: string;
};

export type PushRuntime = {
  vapid?: VapidConfig;
  send?: PushTransport;
  /** Default subject when vapid.subject is unset (must be a mailto: or https: URI per RFC 8292). */
  subject?: string;
};

const subtle = globalThis.crypto.subtle;
const textEncoder = new TextEncoder();
const pendingVapidInit = new WeakMap<Catalog, Promise<{ publicKey: string; privateKey: CryptoKey }>>();

export const MAX_PUSH_SUBSCRIPTIONS_PER_SEAT = 5;

const ALLOWED_PUSH_EXACT_HOSTS = new Set([
  'fcm.googleapis.com',
  'android.googleapis.com',
  'updates.push.services.mozilla.com',
  'web.push.apple.com',
]);

const ALLOWED_PUSH_HOST_SUFFIXES = [
  '.push.services.mozilla.com',
  '.push.apple.com',
  '.notify.windows.com',
];

/** Returns true only for default-port HTTPS URLs hosted by known browser Web Push services. */
export function isAllowedPushEndpoint(raw: string | URL): boolean {
  let parsed: URL;
  try {
    parsed = typeof raw === 'string' ? new URL(raw) : raw;
  } catch {
    return false;
  }
  if (parsed.protocol !== 'https:') return false;
  if (parsed.port !== '' || parsed.username !== '' || parsed.password !== '') return false;
  const host = parsed.hostname.toLowerCase();
  if (!host || host.endsWith('.') || host.includes('..')) return false;
  if (ALLOWED_PUSH_EXACT_HOSTS.has(host)) return true;
  return ALLOWED_PUSH_HOST_SUFFIXES.some((suffix) => host.length > suffix.length && host.endsWith(suffix));
}

export function base64UrlEncode(bytes: Uint8Array): string {
  let binary = '';
  for (let i = 0; i < bytes.length; i++) binary += String.fromCharCode(bytes[i]);
  return btoa(binary).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/g, '');
}

export function base64UrlDecode(str: string): Uint8Array {
  const padded = str.replace(/-/g, '+').replace(/_/g, '/') + '='.repeat((4 - (str.length % 4)) % 4);
  const binary = atob(padded);
  const out = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i++) out[i] = binary.charCodeAt(i);
  return out;
}

function concatBytes(...parts: Uint8Array[]): Uint8Array {
  const total = parts.reduce((acc, p) => acc + p.length, 0);
  const out = new Uint8Array(total);
  let offset = 0;
  for (const p of parts) {
    out.set(p, offset);
    offset += p.length;
  }
  return out;
}

/** Validates a browser PushSubscription payload; returns normalised fields or an error message. */
export function validatePushSubscription(raw: unknown): { ok: true; value: PushSubscriptionInput } | { ok: false; error: string } {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) {
    return { ok: false, error: 'Send a valid browser PushSubscription object.' };
  }
  const obj = raw as Record<string, unknown>;
  if (typeof obj.endpoint !== 'string' || !obj.endpoint.trim() || obj.endpoint.length > 2048) {
    return { ok: false, error: 'The push subscription needs a valid endpoint URL.' };
  }
  let parsed: URL;
  try {
    parsed = new URL(obj.endpoint.trim());
  } catch {
    return { ok: false, error: 'The push subscription endpoint is not a valid URL.' };
  }
  if (parsed.protocol !== 'https:') {
    return { ok: false, error: 'The push subscription endpoint must use HTTPS.' };
  }
  if (!isAllowedPushEndpoint(parsed)) {
    return { ok: false, error: 'The push subscription endpoint must be a supported browser push service.' };
  }
  const keys = obj.keys as Record<string, unknown> | undefined;
  if (!keys || typeof keys !== 'object' || typeof keys.p256dh !== 'string' || typeof keys.auth !== 'string') {
    return { ok: false, error: 'The push subscription needs p256dh and auth encryption keys.' };
  }
  let p256dhBytes: Uint8Array;
  let authBytes: Uint8Array;
  try {
    p256dhBytes = base64UrlDecode(keys.p256dh.trim());
    authBytes = base64UrlDecode(keys.auth.trim());
  } catch {
    return { ok: false, error: 'The push subscription keys must be valid base64url strings.' };
  }
  if (p256dhBytes.length !== 65 || p256dhBytes[0] !== 0x04) {
    return { ok: false, error: 'The push subscription p256dh key must be a 65-byte uncompressed P-256 public key.' };
  }
  if (authBytes.length !== 16) {
    return { ok: false, error: 'The push subscription auth secret must be 16 bytes.' };
  }
  return {
    ok: true,
    value: {
      endpoint: parsed.href,
      keys: {
        p256dh: base64UrlEncode(p256dhBytes),
        auth: base64UrlEncode(authBytes),
      },
    },
  };
}

export type ResolvedVapidKeys = {
  publicKey: string;
  privateKey: CryptoKey;
  subject: string;
};

/** Loads configured VAPID keys or generates and persists a P-256 keypair in catalog settings. */
export async function ensureVapidKeys(catalog: Catalog, runtime?: PushRuntime): Promise<ResolvedVapidKeys> {
  const subject = runtime?.vapid?.subject || runtime?.subject || 'mailto:alerts@boardgamecommons.org';
  const configuredPub = runtime?.vapid?.publicKey?.trim();
  const configuredPriv = runtime?.vapid?.privateKeyJwk;
  if (configuredPub && configuredPriv) {
    const jwk: JsonWebKey = typeof configuredPriv === 'string' ? JSON.parse(configuredPriv) : configuredPriv;
    const privateKey = await subtle.importKey('jwk', jwk, { name: 'ECDSA', namedCurve: 'P-256' }, false, ['sign']);
    return { publicKey: configuredPub, privateKey, subject };
  }
  const storedPub = catalog.setting('vapid_public_key');
  const storedPriv = catalog.setting('vapid_private_jwk');
  if (storedPub && storedPriv) {
    const privateKey = await subtle.importKey('jwk', JSON.parse(storedPriv) as JsonWebKey, { name: 'ECDSA', namedCurve: 'P-256' }, false, ['sign']);
    return { publicKey: storedPub, privateKey, subject };
  }
  const existingInit = pendingVapidInit.get(catalog);
  if (existingInit) {
    const pair = await existingInit;
    return { ...pair, subject };
  }
  const init = (async () => {
    const generated = await subtle.generateKey({ name: 'ECDSA', namedCurve: 'P-256' }, true, ['sign', 'verify']);
    const rawPub = new Uint8Array(await subtle.exportKey('raw', generated.publicKey));
    const jwkPriv = await subtle.exportKey('jwk', generated.privateKey);
    const candidatePub = base64UrlEncode(rawPub);
    const candidatePriv = JSON.stringify(jwkPriv);
    const winner = catalog.initVapidKeys(candidatePub, candidatePriv);
    if (winner.publicKey === candidatePub) {
      return { publicKey: candidatePub, privateKey: generated.privateKey };
    }
    const privateKey = await subtle.importKey('jwk', JSON.parse(winner.privateKeyJwk) as JsonWebKey, { name: 'ECDSA', namedCurve: 'P-256' }, false, ['sign']);
    return { publicKey: winner.publicKey, privateKey };
  })();
  pendingVapidInit.set(catalog, init);
  try {
    const pair = await init;
    return { ...pair, subject };
  } finally {
    if (pendingVapidInit.get(catalog) === init) pendingVapidInit.delete(catalog);
  }
}

/** Creates an RFC 8292 VAPID Authorization header (`vapid t=<jwt>, k=<pub>`). */
export async function buildVapidAuthHeader(endpoint: string, vapid: ResolvedVapidKeys, nowSec = Math.floor(Date.now() / 1000)): Promise<string> {
  const aud = new URL(endpoint).origin;
  const header = base64UrlEncode(textEncoder.encode(JSON.stringify({ typ: 'JWT', alg: 'ES256' })));
  const payload = base64UrlEncode(textEncoder.encode(JSON.stringify({ aud, exp: nowSec + 12 * 3600, sub: vapid.subject })));
  const signingInput = textEncoder.encode(`${header}.${payload}`);
  const sigBuf = await subtle.sign({ name: 'ECDSA', hash: 'SHA-256' }, vapid.privateKey, signingInput);
  const sig = base64UrlEncode(new Uint8Array(sigBuf));
  return `vapid t=${header}.${payload}.${sig}, k=${vapid.publicKey}`;
}

async function hkdf(salt: Uint8Array, ikm: Uint8Array, info: Uint8Array, length: number): Promise<Uint8Array> {
  const key = await subtle.importKey('raw', ikm as BufferSource, 'HKDF', false, ['deriveBits']);
  const bits = await subtle.deriveBits({ name: 'HKDF', hash: 'SHA-256', salt: salt as BufferSource, info: info as BufferSource }, key, length * 8);
  return new Uint8Array(bits);
}

/** Encrypts a UTF-8 JSON payload per RFC 8291 / RFC 8188 (`aes128gcm`). */
export async function encryptWebPushPayload(plaintext: string, p256dhB64: string, authB64: string): Promise<Uint8Array> {
  const uaPublic = base64UrlDecode(p256dhB64);
  const authSecret = base64UrlDecode(authB64);
  const ephemeral = await subtle.generateKey({ name: 'ECDH', namedCurve: 'P-256' }, true, ['deriveBits']);
  const asPublic = new Uint8Array(await subtle.exportKey('raw', ephemeral.publicKey));
  const uaKey = await subtle.importKey('raw', uaPublic as BufferSource, { name: 'ECDH', namedCurve: 'P-256' }, false, []);
  const sharedSecret = new Uint8Array(await subtle.deriveBits({ name: 'ECDH', public: uaKey }, ephemeral.privateKey, 256));

  const keyInfo = concatBytes(textEncoder.encode('WebPush: info\0'), uaPublic, asPublic);
  const ikm = await hkdf(authSecret, sharedSecret, keyInfo, 32);

  const salt = new Uint8Array(16);
  globalThis.crypto.getRandomValues(salt);
  const cek = await hkdf(salt, ikm, textEncoder.encode('Content-Encoding: aes128gcm\0'), 16);
  const nonce = await hkdf(salt, ikm, textEncoder.encode('Content-Encoding: nonce\0'), 12);

  const paddedPlaintext = concatBytes(textEncoder.encode(plaintext), new Uint8Array([0x02]));
  const aesKey = await subtle.importKey('raw', cek as BufferSource, 'AES-GCM', false, ['encrypt']);
  const ciphertext = new Uint8Array(await subtle.encrypt({ name: 'AES-GCM', iv: nonce as BufferSource }, aesKey, paddedPlaintext as BufferSource));

  // RFC 8188 header: 16-byte salt || 4-byte record size (4096) || 1-byte keyid length (65) || 65-byte asPublic
  const rs = new Uint8Array(4);
  new DataView(rs.buffer).setUint32(0, 4096, false);
  return concatBytes(salt, rs, new Uint8Array([asPublic.length]), asPublic, ciphertext);
}

export const PRE_TIMEOUT_MIN_SECONDS = 3600;
export const PRE_TIMEOUT_REMAINING_RATIO = 0.25;

/** Computes the initial alarm timestamp and stage for a turn clock. Clocks >= warningMinSeconds schedule a 25% remaining warning first. */
export function computeAlarmSchedule(
  turnSeconds: number,
  nowMs: number,
  warningMinSeconds = PRE_TIMEOUT_MIN_SECONDS,
): { deadlineMs: number; alarmAtMs: number; alarmStage: 'warning' | 'timeout' } {
  const durationMs = turnSeconds * 1000;
  const deadlineMs = nowMs + durationMs;
  if (turnSeconds >= warningMinSeconds) {
    const warningOffsetMs = Math.round(durationMs * (1 - PRE_TIMEOUT_REMAINING_RATIO));
    return { deadlineMs, alarmAtMs: nowMs + warningOffsetMs, alarmStage: 'warning' };
  }
  return { deadlineMs, alarmAtMs: deadlineMs, alarmStage: 'timeout' };
}

/** Formats remaining milliseconds into a concise human-readable string for low-time push alerts. */
export function formatRemainingPushTime(remainingMs: number): string {
  const totalMinutes = Math.max(1, Math.round(remainingMs / 60_000));
  if (totalMinutes >= 60) {
    const hours = Math.floor(totalMinutes / 60);
    const mins = totalMinutes % 60;
    return mins > 0 ? `${hours}h ${String(mins).padStart(2, '0')}m` : `${hours}h`;
  }
  return `${totalMinutes}m`;
}

/** Minimal, private push payload: only game name, short table id, alert kind, and relative /t/<tableId> path. */
export function buildPushPayload(opts: { tableId: string; gameName: string; kind: PushAlertKind; remainingMs?: number }): PushPayload {
  const payload: PushPayload = {
    kind: opts.kind,
    gameName: opts.gameName || 'Board Game Commons',
    tableId: opts.tableId,
    shortTableId: opts.tableId.slice(0, 6),
    url: `/t/${opts.tableId}`,
  };
  if (opts.kind === 'low-time' && typeof opts.remainingMs === 'number' && Number.isFinite(opts.remainingMs)) {
    payload.remainingText = formatRemainingPushTime(opts.remainingMs);
  }
  return payload;
}

const PUSH_FETCH_TIMEOUT_MS = 10_000;

const defaultTransport: PushTransport = async ({ endpoint, headers, body }) => {
  if (!isAllowedPushEndpoint(endpoint)) {
    throw new Error('Refused push delivery to non-allowlisted endpoint.');
  }
  const res = await fetch(endpoint, {
    method: 'POST',
    headers,
    body: body as BodyInit,
    redirect: 'manual',
    signal: AbortSignal.timeout(PUSH_FETCH_TIMEOUT_MS),
  });
  return { status: res.status };
};

export async function sendPushNotification(
  sub: Pick<PushSubscriptionRow, 'endpoint' | 'p256dh' | 'auth'>,
  seat: string,
  payload: PushPayload,
  vapid: ResolvedVapidKeys,
  transport: PushTransport = defaultTransport,
): Promise<{ ok: boolean; status: number; stale: boolean }> {
  if (!isAllowedPushEndpoint(sub.endpoint)) {
    throw new Error('Refused push delivery to non-allowlisted endpoint.');
  }
  const body = await encryptWebPushPayload(JSON.stringify(payload), sub.p256dh, sub.auth);
  const authorization = await buildVapidAuthHeader(sub.endpoint, vapid);
  const headers: Record<string, string> = {
    authorization,
    'content-encoding': 'aes128gcm',
    'content-type': 'application/octet-stream',
    ttl: payload.kind === 'low-time' ? '1800' : '86400',
    urgency: payload.kind === 'low-time' ? 'high' : 'normal',
  };
  const { status } = await transport({ endpoint: sub.endpoint, headers, body, payload, seat });
  return {
    ok: status >= 200 && status < 300,
    status,
    stale: status === 404 || status === 410,
  };
}

/** Not an HTTP status: the subscription was deleted while its alert was being prepared. */
const GONE = 0;

/** Dispatches push alerts for a table to the target seats, removing any stale 404/410 subscriptions. */
export async function dispatchPushForTable(
  catalog: Catalog,
  opts: {
    tableId: string;
    seats: string[];
    kind: PushAlertKind;
    remainingMs?: number;
    endpointFilter?: string;
    runtime?: PushRuntime;
  },
): Promise<{ sent: number; removed: number; failed: number }> {
  if (!opts.seats.length) return { sent: 0, removed: 0, failed: 0 };
  const table = catalog.table(opts.tableId);
  if (!table) return { sent: 0, removed: 0, failed: 0 };
  const version = catalog.version(table.version_id);
  if (version?.revoked) return { sent: 0, removed: 0, failed: 0 };

  let subs = catalog.pushSubscriptionsForSeats(opts.tableId, opts.seats);
  if (opts.kind === 'low-time') subs = subs.filter((s) => s.warn_low_time !== 0);
  if (opts.endpointFilter) subs = subs.filter((s) => s.endpoint === opts.endpointFilter);
  if (!subs.length) return { sent: 0, removed: 0, failed: 0 };

  const vapid = await ensureVapidKeys(catalog, opts.runtime);
  const transport = opts.runtime?.send ?? defaultTransport;
  const payload = buildPushPayload({
    tableId: opts.tableId,
    gameName: version?.name ?? 'Board Game Commons',
    kind: opts.kind,
    remainingMs: opts.remainingMs,
  });

  let sent = 0;
  let removed = 0;
  let failed = 0;
  await Promise.all(
    subs.map(async (sub) => {
      try {
        const res = await sendPushNotification(sub, sub.seat, payload, vapid, async (req) => {
          // Keys and encryption take time, and the seat may have changed hands since: its alerts are not for the last holder.
          if (!catalog.pushSubscriptionsForSeats(opts.tableId, [sub.seat]).some((s) => s.endpoint === sub.endpoint)) return { status: GONE };
          return transport(req);
        });
        if (res.status === GONE) {
          removed++;
        } else if (res.ok) {
          sent++;
        } else if (res.stale) {
          catalog.deletePushSubscriptionsByEndpoint(sub.endpoint);
          removed++;
        } else {
          failed++;
        }
      } catch {
        failed++;
      }
    }),
  );
  return { sent, removed, failed };
}
