/**
 * Canonical Nigerian mobile number: 234 followed by 10 digits starting 7, 8 or 9
 * (no plus, the form Termii and WhatsApp take). Accepts 0803…, 803…, 234803…,
 * +234 803 …. Returns null for anything that is not a Nigerian mobile number.
 */
export function nigerianMobile(input: string | null | undefined): string | null {
  if (!input) return null;
  let d = input.replace(/\D/g, '');
  if (d.startsWith('0')) d = `234${d.slice(1)}`;
  else if (d.length === 10) d = `234${d}`;
  return /^234[789]\d{9}$/.test(d) ? d : null;
}

/** Never log a full phone number. */
export const maskPhone = (phone: string): string => {
  const d = phone.replace(/\D/g, '');
  return d.length > 4 ? `***${d.slice(-4)}` : '***';
};
