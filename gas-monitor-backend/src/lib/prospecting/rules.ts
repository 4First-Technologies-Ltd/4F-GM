/**
 * Lead finder: pure rules (GoBuyMe's services/crm/prospecting/rules.ts, adapted to gas
 * businesses). Unit-tested. Nothing here talks to the network or the database.
 */

export interface PageContacts {
  emails: string[];
  phones: string[];
  whatsapp: string | null;
  instagram: string | null;
  facebook: string | null;
  /** A contact/about page on the same site, to read when the home page has no email. */
  contactPage: string | null;
  mentionsDelivery: boolean;
  mentionsLpg: boolean;
}

const JUNK_EMAIL = /(example\.|sentry|wixpress|\.png$|\.jpe?g$|\.gif$|\.webp$|@2x|noreply|no-reply|domain\.com)/i;
const unique = <T,>(xs: T[]) => [...new Set(xs)];
const decode = (s: string) => {
  try {
    return decodeURIComponent(s);
  } catch {
    return s;
  }
};

/** "+234 803 123 4567" style, or null when it is not a Nigerian number. */
export function cleanPhone(raw: string): string | null {
  let d = raw.replace(/\D/g, '');
  if (d.startsWith('0')) d = `234${d.slice(1)}`;
  if (!/^234[789]\d{9}$/.test(d) && !/^234[1-9]\d{7,8}$/.test(d)) return null;
  return `+${d.slice(0, 3)} ${d.slice(3, 6)} ${d.slice(6, 9)} ${d.slice(9)}`.trim();
}

/** Contact details and signals from a page's HTML. */
export function extractContacts(html: string, baseUrl: string): PageContacts {
  const hrefs = [...html.matchAll(/href\s*=\s*["']([^"']+)["']/gi)].map((m) => m[1].replace(/&amp;/g, '&').trim());
  const text = html
    .replace(/<script[\s\S]*?<\/script>/gi, ' ')
    .replace(/<style[\s\S]*?<\/style>/gi, ' ')
    .replace(/<[^>]+>/g, ' ')
    .replace(/&nbsp;/g, ' ')
    .replace(/&#64;|&commat;/g, '@')
    .replace(/\s+/g, ' ');

  const emails = unique(
    [
      ...hrefs.filter((h) => /^mailto:/i.test(h)).map((h) => decode(h.slice(7).split('?')[0])),
      ...(text.match(/[a-z0-9._%+-]+@[a-z0-9-]+(?:\.[a-z0-9-]+)*\.[a-z]{2,}/gi) ?? [])
    ].map((e) => e.trim().toLowerCase().replace(/[.,;:]+$/, ''))
  ).filter((e) => /^[^\s@]+@[^\s@]+\.[a-z]{2,}$/.test(e) && !JUNK_EMAIL.test(e) && e.length <= 100);

  const phones = unique(
    [
      ...hrefs.filter((h) => /^tel:/i.test(h)).map((h) => decode(h.slice(4))),
      ...(text.match(/(?:\+?234|\b0)[\s\-.()]*[789][\s\-.()]*[01](?:[\s\-.()]*\d){8}\b/g) ?? [])
    ]
      .map(cleanPhone)
      .filter((p): p is string => !!p)
  );

  let whatsapp: string | null = null;
  for (const h of hrefs) {
    const m = h.match(/(?:wa\.me\/|whatsapp\.com\/send\/?\?(?:.*&)?phone=)\+?(\d{10,15})/i);
    if (m) {
      whatsapp = cleanPhone(m[1]) ?? `+${m[1]}`;
      break;
    }
  }

  const social = (re: RegExp) => {
    for (const h of hrefs) {
      const m = h.match(re);
      if (m) return m[0].replace(/^http:/i, 'https:').replace(/\/$/, '');
    }
    return null;
  };

  let contactPage: string | null = null;
  try {
    const base = new URL(baseUrl);
    for (const h of hrefs) {
      if (!/contact|about|reach-us|get-in-touch/i.test(h) || /^(mailto|tel|javascript|#)/i.test(h)) continue;
      const u = new URL(h, base);
      if (u.host === base.host && u.pathname !== base.pathname) {
        u.hash = '';
        contactPage = u.toString();
        break;
      }
    }
  } catch {
    // Unparseable base: no contact page.
  }

  return {
    emails: emails.slice(0, 5),
    phones: phones.slice(0, 5),
    whatsapp,
    instagram: social(/https?:\/\/(?:www\.)?instagram\.com\/(?!p\/|reel\/|explore\/|accounts\/|stories\/)[A-Za-z0-9_.]{2,30}/i),
    facebook: social(/https?:\/\/(?:www\.|web\.|m\.)?facebook\.com\/(?!sharer|share|dialog|plugins|tr\b|login)[A-Za-z0-9_.\-/]{2,80}/i),
    contactPage,
    mentionsDelivery: /\b(deliver(y|ies|ed|s|ing)?|doorstep|dispatch)\b/i.test(text),
    mentionsLpg: /\b(lpg|cooking gas|gas refill|gas plant|cylinder|propane|butane)\b/i.test(text)
  };
}

export interface FitReason {
  label: string;
  points: number;
}

export interface ScoreInput {
  name: string;
  types: string[];
  city: string | null;
  rating: number | null;
  reviewCount: number | null;
  phone: string | null;
  emails: string[];
  whatsapp: string | null;
  website: string | null;
  businessStatus: string | null;
  mentionsDelivery: boolean;
  mentionsLpg: boolean;
}

/**
 * Fit out of 100 for a gas supplier we want on 4FG, with the reasons. Closed businesses
 * score 0. A missing rating or contact earns nothing, it is never guessed.
 */
export function scoreProspect(p: ScoreInput, target: { city: string | null }): { score: number; reasons: FitReason[] } {
  if (p.businessStatus && p.businessStatus !== 'OPERATIONAL') return { score: 0, reasons: [{ label: 'Not trading (closed)', points: 0 }] };
  const reasons: FitReason[] = [];
  const add = (label: string, points: number) => reasons.push({ label, points });
  if (/\b(gas|lpg|cylinder|propane)\b/i.test(p.name) || p.types.includes('gas_station') || p.mentionsLpg) add('Sells gas', 30);
  if (p.phone || p.whatsapp) add('Has a phone or WhatsApp', 15);
  if (p.emails.length) add('Has an email address', 10);
  if (p.rating != null && p.rating >= 4) add(`Rated ${p.rating.toFixed(1)}`, 10);
  if (p.reviewCount != null && p.reviewCount >= 20) add(`${p.reviewCount} reviews (busy)`, 10);
  if (p.mentionsDelivery) add('Already delivers', 10);
  if (p.website) add('Has a website', 5);
  if (target.city && p.city && p.city.toLowerCase().includes(target.city.toLowerCase())) add(`In ${target.city}`, 10);
  return { score: Math.min(100, reasons.reduce((s, r) => s + r.points, 0)), reasons };
}

export const normalizeName = (name: string) =>
  name
    .toLowerCase()
    .replace(/\b(ltd|limited|nig|nigeria|enterprises?|ventures?|gas|plant|lpg|and|&)\b/g, ' ')
    .replace(/[^a-z0-9]+/g, ' ')
    .trim();

const digits = (p: string | null | undefined) => (p ? p.replace(/\D/g, '').slice(-10) : null);

/** The existing vendor this business already is, by phone or by name in the same city. */
export function matchVendor(
  prospect: { name: string; city: string | null; phone: string | null },
  vendors: { id: string; businessName: string; city: string | null; phone: string }[]
): string | null {
  const key = digits(prospect.phone);
  const name = normalizeName(prospect.name);
  for (const v of vendors) {
    if (key && digits(v.phone) === key) return v.id;
    const sameCity = !prospect.city || !v.city || prospect.city.toLowerCase() === v.city.toLowerCase();
    if (name && sameCity && normalizeName(v.businessName) === name) return v.id;
  }
  return null;
}

/**
 * Suggested first messages. Staff send them by hand. Each says where we found the
 * business and how to decline (NDPA: legitimate interest needs transparency).
 */
export function buildDrafts(p: { name: string; city: string | null }, staffName: string) {
  const where = p.city ? ` in ${p.city}` : '';
  const whatsapp =
    `Hello ${p.name}, I'm ${staffName} from 4FG Monitor. We found your business on Google Maps. ` +
    `We send customers${where} who want cooking gas delivered to verified suppliers, free to join. ` +
    `Would you like to hear more? If not, reply STOP and we won't message again.`;
  const emailSubject = `Customers${where} looking for cooking gas`;
  const email =
    `Hello ${p.name},\n\nI'm ${staffName} from 4FG Monitor (4fgmonitor.com). We found your business on Google Maps.\n\n` +
    `4FG connects households${where} with verified gas suppliers and delivers to their door. Suppliers list their prices, ` +
    `accept orders in our app and get paid to their bank account.\n\nCould we have a 10-minute call this week?\n\n` +
    `If you'd rather not hear from us, just reply "no thanks" and we won't contact you again.\n\n${staffName}\n4FG Monitor`;
  return { whatsapp, emailSubject, email };
}

/** "gas plants in Ikeja" → the city part, for scoring. */
export function cityFromQuery(q: string): string | null {
  const m = q.match(/\b(?:in|near|around|at)\s+([A-Za-z][A-Za-z .'-]{1,40})$/i);
  return m ? m[1].trim() : null;
}
