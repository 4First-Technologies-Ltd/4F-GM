/**
 * Website usage events (searches, listing views, cart changes) for the data framework
 * (§3, §10.1, §11.3). Sent in small batches to POST /api/events, the same intake the app
 * uses. The server drops events from signed-in accounts that switched analytics off;
 * nothing is sent for them here either. No React import: lib/cart.ts calls track().
 */
import { API_BASE_URL } from './api';
import { getAccessToken, getSavedUser } from './storage';

type Ev = { name: string; properties?: Record<string, unknown>; screen?: string; occurredAt: string };

const ANON_KEY = '4fg_anon_id';
const queue: Ev[] = [];
let timer: ReturnType<typeof setTimeout> | null = null;
const sessionId = Math.random().toString(36).slice(2, 14);

function anonymousId(): string {
  try {
    let id = localStorage.getItem(ANON_KEY);
    if (!id) {
      id = `w${Math.random().toString(36).slice(2, 12)}${Date.now().toString(36)}`;
      localStorage.setItem(ANON_KEY, id);
    }
    return id;
  } catch {
    return `w-${sessionId}-anon`;
  }
}

function allowed(): boolean {
  if (typeof window === 'undefined') return false;
  return getSavedUser()?.analyticsOptIn !== false;
}

export function flush(keepalive = false) {
  if (timer) clearTimeout(timer);
  timer = null;
  if (!queue.length || typeof window === 'undefined') return;
  const events = queue.splice(0, 25);
  const token = getAccessToken();
  void fetch(`${API_BASE_URL}/api/events`, {
    method: 'POST',
    keepalive,
    headers: { 'Content-Type': 'application/json', ...(token ? { Authorization: `Bearer ${token}` } : {}) },
    body: JSON.stringify({ platform: 'WEB', anonymousId: anonymousId(), sessionId, events })
  }).catch(() => {});
  if (queue.length) flush(keepalive);
}

/** Queues one event; sent within a few seconds, or when the page is hidden. */
export function track(name: string, properties?: Record<string, unknown>) {
  if (!allowed()) return;
  queue.push({ name, properties, screen: window.location.pathname.slice(0, 100), occurredAt: new Date().toISOString() });
  if (queue.length >= 20) return flush();
  if (!timer) timer = setTimeout(() => flush(), 4000);
}

if (typeof window !== 'undefined') {
  window.addEventListener('pagehide', () => flush(true));
  document.addEventListener('visibilitychange', () => {
    if (document.visibilityState === 'hidden') flush(true);
  });
}
