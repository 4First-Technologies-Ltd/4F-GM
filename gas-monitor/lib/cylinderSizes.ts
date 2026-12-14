/**
 * Cylinder sizes a vendor fills: any weight from 0.5 to 1,000 kg, written "12.5 kg", smallest
 * first. Mirrors the server (gas-monitor-backend/src/lib/cylinderSizes.ts), which decides.
 */

export const MIN_SIZE_KG = 0.5;
export const MAX_SIZE_KG = 1000;
export const MAX_SIZES = 30;
/** Quick picks; vendors may add any other weight. */
export const PRESET_SIZES_KG = [3, 6, 12.5, 25, 50];

export function kgFromSize(v: unknown): number | null {
  if (typeof v === 'number') return Number.isFinite(v) ? v : null;
  if (typeof v !== 'string') return null;
  const m = /^\s*(\d+(?:\.\d+)?)\s*(?:kg|kgs|kilo(?:gram)?s?)?\s*$/i.exec(v);
  return m ? Number(m[1]) : null;
}

export const inRange = (kg: number) => kg >= MIN_SIZE_KG && kg <= MAX_SIZE_KG;
export const sizeLabel = (kg: number) => `${Number(kg.toFixed(2))} kg`;

/** Weights in range, one spelling, deduplicated, smallest first. */
export function tidySizes(list: readonly (string | number)[]): string[] {
  const kgs = new Set<number>();
  for (const v of list) {
    const kg = kgFromSize(v);
    if (kg != null && inRange(kg)) kgs.add(Number(kg.toFixed(2)));
  }
  return [...kgs].sort((a, b) => a - b).map(sizeLabel);
}
