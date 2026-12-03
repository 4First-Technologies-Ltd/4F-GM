/** Nigeria's 36 states and the FCT, as on the website (`gas-monitor-web-v2/lib/nigeria.ts`). */
export const NIGERIAN_STATES = [
  'Abia', 'Adamawa', 'Akwa Ibom', 'Anambra', 'Bauchi', 'Bayelsa', 'Benue', 'Borno', 'Cross River', 'Delta',
  'Ebonyi', 'Edo', 'Ekiti', 'Enugu', 'Gombe', 'Imo', 'Jigawa', 'Kaduna', 'Kano', 'Katsina', 'Kebbi', 'Kogi',
  'Kwara', 'Lagos', 'Nasarawa', 'Niger', 'Ogun', 'Ondo', 'Osun', 'Oyo', 'Plateau', 'Rivers', 'Sokoto',
  'Taraba', 'Yobe', 'Zamfara', 'Federal Capital Territory',
] as const;

/** "Lagos State", "lagos", "FCT", "Abuja" → the name in the list above, or null. */
export function normalizeState(input: string | null | undefined): string | null {
  if (!input) return null;
  const v = input.trim().toLowerCase().replace(/\s+state$/, '');
  if (v === 'fct' || v === 'abuja' || v.startsWith('federal capital')) return 'Federal Capital Territory';
  return NIGERIAN_STATES.find((s) => s.toLowerCase() === v) ?? null;
}

/** Short label: the FCT is better known as Abuja. */
export const stateLabel = (s: string) => (s === 'Federal Capital Territory' ? 'Abuja (FCT)' : s);
