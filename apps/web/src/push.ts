// Browser Web Push subscription management bound to local seat tokens (zero accounts).
import { isLocal } from './local/room.ts';
import { api, pushWarnLowTime, seats, settings } from './store.ts';

export type PushSupportState =
  | 'supported'
  | 'denied'
  | 'ios-home-screen-required'
  | 'push-unsupported'
  | 'unsupported';

export type SerializedPushSubscription = {
  endpoint: string;
  keys: {
    p256dh: string;
    auth: string;
  };
};

let activeEndpoint: string | null = null;

/** Seats at a host's tables. A table on this device waits for nobody, so it has no alerts. */
const hostedSeats = () => Object.entries(seats()).filter(([tableId]) => !isLocal(tableId));

/** True when this browser session holds an active PushManager subscription. */
export function hasActivePushSubscription(): boolean {
  return activeEndpoint !== null;
}

/** Converts a base64url VAPID public key string into a Uint8Array for PushManager.subscribe(). */
export function urlBase64ToUint8Array(base64String: string): Uint8Array<ArrayBuffer> {
  const padding = '='.repeat((4 - (base64String.length % 4)) % 4);
  const base64 = (base64String + padding).replace(/-/g, '+').replace(/_/g, '/');
  const raw = atob(base64);
  const buffer = new ArrayBuffer(raw.length);
  const out = new Uint8Array(buffer);
  for (let i = 0; i < raw.length; i++) out[i] = raw.charCodeAt(i);
  return out;
}

export function isIosBrowser(nav: Partial<Navigator> = typeof navigator !== 'undefined' ? navigator : {}): boolean {
  const ua = (nav.userAgent ?? '').toLowerCase();
  const platform = (nav.platform ?? '').toLowerCase();
  const touchPoints = typeof nav.maxTouchPoints === 'number' ? nav.maxTouchPoints : 0;
  return /iphone|ipad|ipod/.test(ua) || (platform.includes('mac') && touchPoints > 1);
}

export function isStandaloneDisplay(
  win: Partial<Window> = typeof window !== 'undefined' ? window : {},
  nav: Partial<Navigator> & { standalone?: boolean } = typeof navigator !== 'undefined' ? (navigator as Navigator & { standalone?: boolean }) : {},
): boolean {
  if (nav.standalone === true) return true;
  try {
    return Boolean(win.matchMedia?.('(display-mode: standalone)').matches);
  } catch {
    return false;
  }
}

/** Determines whether this browser supports off-tab Web Push, tab-only Notification fallback, or requires iOS Home Screen install. */
export function getPushSupport(env?: {
  notification?: typeof Notification;
  nav?: Partial<Navigator> & { standalone?: boolean };
  win?: Partial<Window> & { PushManager?: unknown };
}): PushSupportState {
  const win = env?.win ?? (typeof window !== 'undefined' ? (window as Window & { PushManager?: unknown }) : undefined);
  const nav = env?.nav ?? (typeof navigator !== 'undefined' ? (navigator as Navigator & { standalone?: boolean }) : undefined);
  const notif = env?.notification ?? (typeof Notification !== 'undefined' ? Notification : undefined);
  const hasPushManager = Boolean(win && 'PushManager' in win && win.PushManager !== undefined);
  const hasSw = Boolean(nav && 'serviceWorker' in nav && nav.serviceWorker);

  if (nav && isIosBrowser(nav) && !isStandaloneDisplay(win, nav) && !hasPushManager) {
    return 'ios-home-screen-required';
  }
  if (!notif) return 'unsupported';
  if (notif.permission === 'denied') return 'denied';
  if (!hasSw || !hasPushManager) return 'push-unsupported';
  return 'supported';
}

export function pushSupportMessage(state: PushSupportState): string {
  switch (state) {
    case 'ios-home-screen-required':
      return 'Add Board Game Commons to your Home Screen in Safari to enable push alerts on iOS.';
    case 'denied':
      return 'Notifications are blocked in browser settings.';
    case 'push-unsupported':
      return 'Background push is not supported in this browser; alerts will only fire while a tab is open.';
    case 'unsupported':
      return 'Notifications are not supported in this browser.';
    default:
      return '';
  }
}

export function serializeSubscription(sub: PushSubscription): SerializedPushSubscription | null {
  const json = typeof sub.toJSON === 'function' ? sub.toJSON() : null;
  const endpoint = json?.endpoint ?? sub.endpoint;
  const p256dh = json?.keys?.p256dh;
  const auth = json?.keys?.auth;
  if (!endpoint || !p256dh || !auth) return null;
  return { endpoint, keys: { p256dh, auth } };
}

async function getServiceWorkerRegistration(): Promise<ServiceWorkerRegistration | null> {
  if (typeof navigator === 'undefined' || !('serviceWorker' in navigator)) return null;
  try {
    const existing = await navigator.serviceWorker.getRegistration();
    if (existing) return existing;
    await navigator.serviceWorker.register('/sw.js');
    return await navigator.serviceWorker.ready;
  } catch {
    return null;
  }
}

/** Reads the existing browser PushSubscription if any, updating the cached active endpoint. */
export async function getExistingPushSubscription(): Promise<SerializedPushSubscription | null> {
  if (getPushSupport() !== 'supported') {
    activeEndpoint = null;
    return null;
  }
  try {
    const reg = await navigator.serviceWorker.getRegistration();
    const sub = await reg?.pushManager?.getSubscription();
    const serialized = sub ? serializeSubscription(sub) : null;
    activeEndpoint = serialized?.endpoint ?? null;
    return serialized;
  } catch {
    activeEndpoint = null;
    return null;
  }
}

/** Ensures a PushManager subscription exists using the host's VAPID public key. */
export async function ensurePushSubscription(): Promise<{ subscription: SerializedPushSubscription | null; error?: string }> {
  const support = getPushSupport();
  if (support !== 'supported') {
    activeEndpoint = null;
    return { subscription: null, error: pushSupportMessage(support) };
  }
  const reg = await getServiceWorkerRegistration();
  if (!reg?.pushManager) {
    activeEndpoint = null;
    return { subscription: null, error: 'Could not register the push service worker.' };
  }
  try {
    let sub = await reg.pushManager.getSubscription();
    if (!sub) {
      const vapid = await api('GET', '/push/vapid-public-key');
      if (vapid.error || typeof vapid.publicKey !== 'string') {
        return { subscription: null, error: vapid.error ?? 'Could not fetch the push key from the host.' };
      }
      sub = await reg.pushManager.subscribe({
        userVisibleOnly: true,
        applicationServerKey: urlBase64ToUint8Array(vapid.publicKey),
      });
    }
    const serialized = serializeSubscription(sub);
    activeEndpoint = serialized?.endpoint ?? null;
    if (!serialized) return { subscription: null, error: 'The browser returned an incomplete push subscription.' };
    return { subscription: serialized };
  } catch {
    activeEndpoint = null;
    return { subscription: null, error: 'Could not subscribe this browser to push alerts.' };
  }
}

/** Registers or refreshes one local seat's push subscription on the host. */
export async function syncSeatPushSubscription(
  tableId: string,
  token: string,
  opts?: { subscription?: SerializedPushSubscription | null; warnLowTime?: boolean },
): Promise<boolean> {
  if (isLocal(tableId) || !settings().notifications) return false;
  const sub = opts?.subscription ?? (await getExistingPushSubscription()) ?? (await ensurePushSubscription()).subscription;
  if (!sub) return false;
  const res = await api('PUT', `/tables/${encodeURIComponent(tableId)}/push-subscription`, {
    token,
    subscription: sub,
    warnLowTime: opts?.warnLowTime ?? pushWarnLowTime(),
  });
  return !res.error;
}

/** Syncs all locally stored seats from `seats()` with the current browser PushSubscription. */
export async function syncAllSeatPushSubscriptions(
  opts?: { subscription?: SerializedPushSubscription | null; warnLowTime?: boolean },
): Promise<{ synced: number; total: number; subscription: SerializedPushSubscription | null; error?: string }> {
  const ensured = opts?.subscription ? { subscription: opts.subscription } : await ensurePushSubscription();
  if (!ensured.subscription) {
    return { synced: 0, total: hostedSeats().length, subscription: null, error: ensured.error };
  }
  const entries = hostedSeats();
  const warnLowTime = opts?.warnLowTime ?? pushWarnLowTime();
  let synced = 0;
  await Promise.all(
    entries.map(async ([tableId, entry]) => {
      const res = await api('PUT', `/tables/${encodeURIComponent(tableId)}/push-subscription`, {
        token: entry.token,
        subscription: ensured.subscription,
        warnLowTime,
      });
      if (!res.error) synced++;
    }),
  );
  return { synced, total: entries.length, subscription: ensured.subscription };
}

/** Removes a single seat's push subscription for this device's endpoint. */
export async function removeSeatPushSubscription(tableId: string, token: string): Promise<void> {
  if (isLocal(tableId)) return;
  const endpoint = activeEndpoint ?? (await getExistingPushSubscription())?.endpoint;
  if (!endpoint) return;
  await api('DELETE', `/tables/${encodeURIComponent(tableId)}/push-subscription`, { token, endpoint });
}

/** Deletes all local seats' push subscriptions for this device and unsubscribes PushManager. */
/** Asks the browser for alerts and turns them on for every seat it holds. `hint` says what is missing. */
export async function enableAlerts(): Promise<{ on: boolean; subscribed: boolean; hint: string }> {
  const support = getPushSupport();
  if (support === 'ios-home-screen-required' || support === 'unsupported' || support === 'denied') return { on: false, subscribed: false, hint: pushSupportMessage(support) };
  try {
    const permission = Notification.permission === 'granted' ? 'granted' : await Notification.requestPermission();
    if (permission !== 'granted') return { on: false, subscribed: false, hint: 'Browser notification permission was not granted.' };
    if (support === 'push-unsupported') return { on: true, subscribed: false, hint: pushSupportMessage(support) };
    const { subscription, error } = await ensurePushSubscription();
    if (!subscription) return { on: true, subscribed: false, hint: error ?? 'Could not subscribe to background push; tab alerts remain enabled.' };
    await syncAllSeatPushSubscriptions({ subscription, warnLowTime: pushWarnLowTime() });
    return { on: true, subscribed: true, hint: '' };
  } catch {
    return { on: false, subscribed: false, hint: 'Could not enable push alerts.' };
  }
}

export async function disablePushSubscriptions(): Promise<void> {
  let sub: PushSubscription | null = null;
  let endpoint = activeEndpoint;
  if (typeof navigator !== 'undefined' && 'serviceWorker' in navigator) {
    try {
      const reg = await navigator.serviceWorker.getRegistration();
      sub = (await reg?.pushManager?.getSubscription()) ?? null;
      if (sub?.endpoint) endpoint = sub.endpoint;
    } catch {}
  }
  const entries = hostedSeats();
  if (entries.length) {
    await Promise.all(
      entries.map(([tableId, entry]) =>
        api('DELETE', `/tables/${encodeURIComponent(tableId)}/push-subscription`, {
          token: entry.token,
          ...(endpoint ? { endpoint } : {}),
        }),
      ),
    );
  }
  if (sub) {
    try {
      await sub.unsubscribe();
    } catch {}
  }
  activeEndpoint = null;
}

/** Sends a test push alert through the host for an active local table, or a local SW notification when no tables exist yet. */
export async function sendTestPushAlert(): Promise<{ ok: boolean; message: string }> {
  const entries = hostedSeats();
  const sub = (await getExistingPushSubscription()) ?? (await ensurePushSubscription()).subscription;
  if (entries.length > 0 && sub) {
    const [tableId, entry] = entries[0];
    // Ensure the table is registered first in case it was joined before subscription finished.
    await api('PUT', `/tables/${encodeURIComponent(tableId)}/push-subscription`, {
      token: entry.token,
      subscription: sub,
      warnLowTime: pushWarnLowTime(),
    });
    const res = await api('POST', `/tables/${encodeURIComponent(tableId)}/push-test`, {
      token: entry.token,
      endpoint: sub.endpoint,
    });
    if (!res.error && res.sent > 0) return { ok: true, message: 'Test alert sent' };
  }
  // Fallback: show a local notification via the service worker or Notification API when no remote push endpoint or table exists.
  if (typeof Notification !== 'undefined' && Notification.permission === 'granted') {
    try {
      const reg = await getServiceWorkerRegistration();
      if (reg && typeof reg.showNotification === 'function') {
        await reg.showNotification('Test alert — Board Game Commons', {
          body: 'Browser push alerts are active on this device.',
          tag: 'bgc-test-device',
          icon: '/icon.svg',
          data: { url: '/queue' },
        });
        return { ok: true, message: 'Test alert sent' };
      }
      new Notification('Test alert — Board Game Commons', {
        body: 'Browser alerts are active on this device.',
        tag: 'bgc-test-device',
      });
      return { ok: true, message: 'Test alert sent' };
    } catch {}
  }
  return { ok: false, message: 'Could not send test alert.' };
}
