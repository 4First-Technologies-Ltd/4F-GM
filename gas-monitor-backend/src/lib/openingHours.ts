import { z } from 'zod';

/**
 * Branch opening hours (GoBuyMe's storeHours/availability services, adapted).
 *
 * Stored on `Branch.openingHours` as `{ mon: { open: "08:00", close: "18:00" }, tue: null, ... }`:
 *  - a day with `{ open, close }` is open between those times (24h, Lagos time);
 *    a close earlier than the open runs past midnight ("18:00"–"02:00");
 *  - a day set to `null` is closed all day;
 *  - a day left out, or no hours at all, is open all day (branches created before hours existed).
 *
 * All decisions are made on the server against server time in Africa/Lagos
 * (UTC+1 all year, no daylight saving), so a phone with a wrong clock cannot
 * order from a closed branch. `Branch.acceptingOrders = false` is the vendor's
 * "pause orders" switch and wins over the hours.
 */

export const DAYS = ['sun', 'mon', 'tue', 'wed', 'thu', 'fri', 'sat'] as const;
export type Day = (typeof DAYS)[number];

const time = z.string().regex(/^([01]\d|2[0-3]):[0-5]\d$/, 'Use a 24-hour time like 08:00');
const daySchema = z
  .object({ open: time, close: time })
  .refine((d) => d.open !== d.close, 'Opening and closing times must differ')
  .nullable();

export const openingHoursSchema = z
  .object(Object.fromEntries(DAYS.map((d) => [d, daySchema.optional()])) as Record<Day, z.ZodOptional<typeof daySchema>>)
  .strict();

export type OpeningHours = z.infer<typeof openingHoursSchema>;
export type DayHours = { open: string; close: string } | null;

const LAGOS_OFFSET_MIN = 60;

/** Lagos weekday (0 = Sunday) and minutes since midnight. */
export function lagosClock(now: Date): { day: number; minutes: number } {
  const t = new Date(now.getTime() + LAGOS_OFFSET_MIN * 60_000);
  return { day: t.getUTCDay(), minutes: t.getUTCHours() * 60 + t.getUTCMinutes() };
}

const toMin = (hhmm: string) => Number(hhmm.slice(0, 2)) * 60 + Number(hhmm.slice(3, 5));

/** Hours as stored, or null when the stored value is missing or not in the expected shape (= always open). */
export function readHours(raw: unknown): OpeningHours | null {
  if (raw == null) return null;
  const parsed = openingHoursSchema.safeParse(raw);
  // {} (hours cleared) is the same as no hours.
  return parsed.success && Object.keys(parsed.data).length > 0 ? parsed.data : null;
}

/** "8am", "6:30pm", "12 midnight". */
export function formatTime(hhmm: string): string {
  const m = toMin(hhmm);
  if (m === 0) return '12 midnight';
  const h = Math.floor(m / 60);
  const min = m % 60;
  const suffix = h < 12 ? 'am' : 'pm';
  const h12 = h % 12 === 0 ? 12 : h % 12;
  return min ? `${h12}:${String(min).padStart(2, '0')}${suffix}` : `${h12}${suffix}`;
}

function dayHours(hours: OpeningHours, day: number): DayHours | undefined {
  return hours[DAYS[day]];
}

/** Is a time (minutes since midnight on `day`) inside the hours? Handles hours that run past midnight. */
function openAt(hours: OpeningHours, day: number, minutes: number): { open: boolean; closesAt?: string } {
  const today = dayHours(hours, day);
  if (today === undefined) return { open: true };
  if (today) {
    const o = toMin(today.open);
    const c = toMin(today.close);
    if (c > o && minutes >= o && minutes < c) return { open: true, closesAt: today.close };
    if (c < o && minutes >= o) return { open: true, closesAt: today.close };
  }
  // Yesterday's hours may run past midnight into today.
  const y = dayHours(hours, (day + 6) % 7);
  if (y) {
    const o = toMin(y.open);
    const c = toMin(y.close);
    if (c < o && minutes < c) return { open: true, closesAt: y.close };
  }
  return { open: false };
}

export type AvailabilityStatus = 'OPEN' | 'CLOSED' | 'PAUSED';

export interface Availability {
  status: AvailabilityStatus;
  openNow: boolean;
  /** One line for cards: "Open until 6pm", "Opens 8am tomorrow", "Not taking orders right now". */
  label: string;
  /** When closed: the next opening, "8am tomorrow". */
  opensAt?: string;
}

/** Next opening after now, within the coming week: "8am", "8am tomorrow", "8am Monday". */
function nextOpening(hours: OpeningHours, day: number, minutes: number): string | null {
  const names = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'];
  for (let i = 0; i < 8; i++) {
    const d = (day + i) % 7;
    const h = dayHours(hours, d);
    if (h === undefined) return i === 0 ? null : i === 1 ? 'tomorrow' : names[d];
    if (!h) continue;
    if (i === 0 && toMin(h.open) <= minutes) continue;
    const when = formatTime(h.open);
    return i === 0 ? when : i === 1 ? `${when} tomorrow` : `${when} ${names[d]}`;
  }
  return null;
}

export function branchAvailability(
  branch: { openingHours?: unknown; acceptingOrders?: boolean | null } | null | undefined,
  now = new Date()
): Availability {
  if (!branch) return { status: 'OPEN', openNow: true, label: 'Open' };
  if (branch.acceptingOrders === false) {
    return { status: 'PAUSED', openNow: false, label: 'Not taking orders right now' };
  }
  const hours = readHours(branch.openingHours);
  if (!hours) return { status: 'OPEN', openNow: true, label: 'Open' };
  const { day, minutes } = lagosClock(now);
  const at = openAt(hours, day, minutes);
  if (at.open) {
    return { status: 'OPEN', openNow: true, label: at.closesAt ? `Open until ${formatTime(at.closesAt)}` : 'Open' };
  }
  const next = nextOpening(hours, day, minutes);
  return { status: 'CLOSED', openNow: false, label: next ? `Closed · opens ${next}` : 'Closed', ...(next ? { opensAt: next } : {}) };
}

/** Week summary for a listing page: [{ day: "Mon", hours: "8am – 6pm" | "Closed" | "Open all day" }]. */
export function weekSummary(raw: unknown): { day: string; hours: string }[] | null {
  const hours = readHours(raw);
  if (!hours) return null;
  const order: Day[] = ['mon', 'tue', 'wed', 'thu', 'fri', 'sat', 'sun'];
  return order.map((d) => {
    const h = hours[d];
    return {
      day: d.charAt(0).toUpperCase() + d.slice(1),
      hours: h === undefined ? 'Open all day' : h === null ? 'Closed' : `${formatTime(h.open)} – ${formatTime(h.close)}`
    };
  });
}
