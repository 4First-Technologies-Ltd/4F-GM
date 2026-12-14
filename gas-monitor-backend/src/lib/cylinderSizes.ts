import { z } from 'zod';

/**
 * Cylinder sizes a gas vendor fills (decision 2026-12-13): any weight from 0.5 to 1,000 kg,
 * typed by the vendor or picked from the presets, not only 6 / 12.5 / 50 kg. A size is priced
 * as price per kg × its weight (lib/pricing.ts), so every orderable size must be a weight.
 *
 * Sizes are stored and shown in one spelling ("12.5 kg") so the same size never appears twice
 * ("12.5kg" from the website, "12.5 kg" from the app), sorted smallest first, and customers'
 * choices are matched by weight, not by spelling. Old listings are tidied when read; free text
 * in `otherSizes` that is a weight joins the sizes, anything else ("Bulk tank") stays a note
 * that cannot be ordered, and the vendor is told (`unorderableSizes`).
 */

export const MIN_SIZE_KG = 0.5;
export const MAX_SIZE_KG = 1000;
export const MAX_SIZES = 30;

/** The weight in a size: "12.5", "12.5kg", "12.5 kg", "12.5 KG" or 12.5. Null if there is none. */
export function kgFromSize(v: unknown): number | null {
  if (typeof v === 'number') return Number.isFinite(v) ? v : null;
  if (typeof v !== 'string') return null;
  const m = /^\s*(\d+(?:\.\d+)?)\s*(?:kg|kgs|kilo(?:gram)?s?)?\s*$/i.exec(v);
  return m ? Number(m[1]) : null;
}

export const inRange = (kg: number) => kg >= MIN_SIZE_KG && kg <= MAX_SIZE_KG;

/** "12.5 kg": up to two decimals, no trailing zeros. */
export function sizeLabel(kg: number): string {
  return `${Number(kg.toFixed(2))} kg`;
}

/**
 * A listing's sizes, tidied: weights in range (deduplicated, smallest first) and whatever is
 * left over (not a weight, or out of range), which customers cannot order.
 */
export function splitSizes(cylinderSizes: readonly string[], otherSizes?: string | null): { sizes: string[]; unorderable: string[] } {
  const parts = [...cylinderSizes, ...(otherSizes ?? '').split(',')].map((s) => s.trim()).filter(Boolean);
  const kgs = new Set<number>();
  const unorderable: string[] = [];
  for (const p of parts) {
    const kg = kgFromSize(p);
    if (kg != null && inRange(kg)) kgs.add(Number(kg.toFixed(2)));
    else unorderable.push(p);
  }
  return { sizes: [...kgs].sort((a, b) => a - b).map(sizeLabel), unorderable };
}

const SIZE_ERROR = `Each cylinder size must be a weight between ${MIN_SIZE_KG} and ${MAX_SIZE_KG.toLocaleString('en-NG')} kg, like 12.5`;

/** Sizes from a form: numbers or "12.5 kg"-style text, each a weight in range. Tidied on the way in. */
export const cylinderSizesSchema = z
  .array(z.union([z.string(), z.number()]))
  .max(MAX_SIZES, `At most ${MAX_SIZES} sizes`)
  .superRefine((list, ctx) => {
    for (const v of list) {
      const kg = kgFromSize(v);
      if (kg == null || !inRange(kg)) {
        ctx.addIssue({ code: 'custom', message: SIZE_ERROR });
        return;
      }
    }
  })
  .transform((list) => splitSizes(list.map(String)).sizes);

/**
 * What a listing write stores: the typed sizes plus any weights in the old free-text field
 * (older app builds), tidied; non-weight notes stay in `otherSizes`. A weight out of range in
 * the free text is refused like a typed one.
 */
export function sizesForWrite(
  cylinderSizes: string[] | undefined,
  otherSizes: string | null | undefined,
  /** On an edit: the sizes already saved, kept when only the free text is sent. */
  existing: readonly string[] = []
): { cylinderSizes?: string[]; otherSizes?: string | null } | { error: string } {
  if (cylinderSizes === undefined && otherSizes === undefined) return {};
  const extra = (otherSizes ?? '').split(',').map((s) => s.trim()).filter(Boolean);
  const weights = extra.filter((p) => kgFromSize(p) != null);
  if (weights.some((p) => !inRange(kgFromSize(p)!))) return { error: SIZE_ERROR };
  const notes = extra.filter((p) => kgFromSize(p) == null);
  return {
    ...(cylinderSizes !== undefined || weights.length ? { cylinderSizes: splitSizes([...(cylinderSizes ?? existing), ...weights]).sizes } : {}),
    ...(otherSizes !== undefined ? { otherSizes: notes.length ? notes.join(', ') : null } : {})
  };
}

/**
 * A listing as clients read it: `cylinderSizes` tidied (weights from the old free text
 * included), `otherSizes` = only the notes that are not weights. Accessories pass through.
 */
export function withTidySizes<T extends { cylinderSizes?: string[]; otherSizes?: string | null; kind?: string | null }>(l: T): T {
  if (l.kind === 'ACCESSORY' || !Array.isArray(l.cylinderSizes)) return l;
  const { sizes } = splitSizes(l.cylinderSizes, l.otherSizes);
  const notes = (l.otherSizes ?? '').split(',').map((s) => s.trim()).filter((p) => p && kgFromSize(p) == null);
  return { ...l, cylinderSizes: sizes, otherSizes: notes.length ? notes.join(', ') : null };
}

/** For the vendor: the same, plus the entries customers cannot order (not a weight, or out of range). */
export function withVendorSizes<T extends { cylinderSizes?: string[]; otherSizes?: string | null; kind?: string | null }>(l: T): T & { unorderableSizes: string[] } {
  if (l.kind === 'ACCESSORY' || !Array.isArray(l.cylinderSizes)) return { ...l, unorderableSizes: [] };
  return { ...withTidySizes(l), unorderableSizes: splitSizes(l.cylinderSizes, l.otherSizes).unorderable };
}
