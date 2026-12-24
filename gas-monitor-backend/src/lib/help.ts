import type { HelpAudience } from '@prisma/client';
import { prisma } from './prisma';
import { HELP_SEED } from './helpContent';

/**
 * Help centre (articles written in admin, read by the website and the app).
 *
 * Body format is deliberately tiny so web and mobile render it the same way without a markdown
 * library: a blank line starts a paragraph; "## " is a heading; "- " a bullet; "1. " a numbered
 * step; **bold** inside any line. Nothing else (no HTML, no links, no images).
 */

export const HELP_AUDIENCES = ['ALL', 'CONSUMER', 'VENDOR', 'STAFF', 'RIDER', 'COMPANY'] as const;
export type HelpAudienceValue = (typeof HELP_AUDIENCES)[number];

export const MAX_HELP_TITLE = 120;
export const MAX_HELP_SUMMARY = 240;
export const MAX_HELP_BODY = 8000;
export const MAX_HELP_CATEGORY = 60;

export const isAudience = (v: unknown): v is HelpAudienceValue => typeof v === 'string' && (HELP_AUDIENCES as readonly string[]).includes(v);

/** Articles for one audience: the ones for everyone plus that audience's own. No audience = every one. */
export function audienceWhere(audience?: string | null): { audience?: { in: HelpAudience[] } } {
  if (!audience || !isAudience(audience) || audience === 'ALL') return {};
  return { audience: { in: ['ALL', audience] as HelpAudience[] } };
}

// ── Seeding ──────────────────────────────────────────────────────────────────

let seeded: Promise<void> | null = null;

/**
 * Inserts any seeded article whose slug is not in the table yet. Rows already there (edited,
 * unpublished or not) are never touched, so admin wording always wins; new seeded articles from a
 * later release simply appear. Runs once per process.
 */
export function ensureHelpSeeded(): Promise<void> {
  if (!seeded) {
    seeded = prisma.helpArticle
      .createMany({
        data: HELP_SEED.map((a, i) => ({
          slug: a.slug,
          audience: a.audience,
          category: a.category,
          title: a.title,
          summary: a.summary,
          body: a.body,
          screen: a.screen ?? null,
          keywords: a.keywords ?? [],
          sortOrder: a.sortOrder ?? (i + 1) * 10,
          origin: 'SEED'
        })),
        skipDuplicates: true
      })
      .then(() => undefined)
      .catch((e) => {
        seeded = null; // try again on the next request
        console.warn('[help] seeding failed', (e as Error).message);
      });
  }
  return seeded;
}

/** For tests. */
export function resetHelpSeedCache() {
  seeded = null;
}

// ── Search ───────────────────────────────────────────────────────────────────

const STOP = new Set([
  'a', 'an', 'the', 'is', 'are', 'was', 'were', 'be', 'to', 'of', 'in', 'on', 'at', 'for', 'and', 'or', 'it', 'my', 'me', 'i', 'we', 'you',
  'do', 'does', 'did', 'how', 'what', 'why', 'when', 'where', 'can', 'could', 'should', 'would', 'with', 'from', 'this', 'that', 'there',
  'not', 'no', 'get', 'got', 'have', 'has', 'am', 'if', 'so', 'but', 'about', 'any', 'your', 'our'
]);

const stem = (w: string) => (w.length > 4 && w.endsWith('ies') ? `${w.slice(0, -3)}y` : w.length > 3 && w.endsWith('s') && !w.endsWith('ss') ? w.slice(0, -1) : w);

export function tokens(text: string): string[] {
  return Array.from(
    new Set(
      text
        .toLowerCase()
        .replace(/[^a-z0-9₦\s]/g, ' ')
        .split(/\s+/)
        .filter((w) => w.length > 1 && !STOP.has(w))
        .map(stem)
    )
  );
}

export interface SearchableArticle {
  title: string;
  summary: string;
  body: string;
  category: string;
  keywords: string[];
}

/** 0 = no match. Words in the title and keywords count most, the body least. */
export function scoreArticle(a: SearchableArticle, words: string[]): number {
  if (!words.length) return 0;
  const title = tokens(a.title);
  const keys = tokens(a.keywords.join(' '));
  const cat = tokens(a.category);
  const summary = tokens(a.summary);
  const body = new Set(tokens(a.body));
  let score = 0;
  let hit = 0;
  for (const w of words) {
    let s = 0;
    if (title.includes(w)) s += 6;
    if (keys.includes(w)) s += 5;
    if (cat.includes(w)) s += 2;
    if (summary.includes(w)) s += 2;
    if (body.has(w)) s += 1;
    if (s > 0) hit += 1;
    score += s;
  }
  // Matching more of the words matters more than matching one of them hard.
  return score * (0.5 + hit / words.length);
}

export function rank<T extends SearchableArticle>(articles: T[], query: string, limit = 20): T[] {
  const words = tokens(query);
  return articles
    .map((a) => ({ a, s: scoreArticle(a, words) }))
    .filter((x) => x.s > 0)
    .sort((x, y) => y.s - x.s)
    .slice(0, limit)
    .map((x) => x.a);
}

// ── Validation of what an admin writes ───────────────────────────────────────

/** Slugs are part of web addresses and are referenced by the app's ? buttons, so they stay simple. */
export const SLUG_RE = /^[a-z0-9]+(?:-[a-z0-9]+)*$/;

/** Screen keys the app can open an article for. Free text on purpose (the app decides which exist). */
export const SCREEN_RE = /^[a-z][a-z0-9_.-]{1,60}$/;

/** What a plain-text preview of an article body looks like (for search snippets). */
export function plainText(body: string): string {
  return body
    .replace(/^#{1,3}\s+/gm, '')
    .replace(/^(\s*)([-*]|\d+\.)\s+/gm, '')
    .replace(/\*\*(.+?)\*\*/g, '$1')
    .replace(/\s+/g, ' ')
    .trim();
}
