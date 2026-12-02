import { prisma } from './prisma';

/**
 * Records "last seen" (`User.lastActiveAt`) for the inactivity automation (lib/automations.ts).
 * Called from `requireAuth` on every signed-in request, so the app, the website and every role
 * count. Throttled: a busy user costs one write per window, not one per request. Ported from
 * GoBuyMe's activity.service.
 */
export const ACTIVITY_THROTTLE_MS = 6 * 60 * 60 * 1000;
const MAX_TRACKED = 50_000;

const recent = new Map<string, number>();

/** Fire-and-forget: never blocks or fails a request. */
export function touchActive(userId: string, now = new Date()): void {
  const last = recent.get(userId);
  if (last !== undefined && now.getTime() - last < ACTIVITY_THROTTLE_MS) return;
  if (recent.size >= MAX_TRACKED) recent.clear();
  recent.set(userId, now.getTime());

  // The database condition also throttles across restarts.
  try {
    Promise.resolve(
      prisma.user.updateMany({
        where: { id: userId, OR: [{ lastActiveAt: null }, { lastActiveAt: { lt: new Date(now.getTime() - ACTIVITY_THROTTLE_MS) } }] },
        data: { lastActiveAt: now }
      })
    ).catch(() => recent.delete(userId));
  } catch {
    recent.delete(userId);
  }
}

/** Tests only. */
export function _resetActivityCache(): void {
  recent.clear();
}
