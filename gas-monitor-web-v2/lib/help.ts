import type { HelpAudience, UserRole } from '@/lib/api';

export const HELP_AUDIENCES: { id: HelpAudience; label: string }[] = [
  { id: 'CONSUMER', label: 'Customers' },
  { id: 'VENDOR', label: 'Vendors' },
  { id: 'STAFF', label: 'Business staff' },
  { id: 'RIDER', label: 'Riders' },
  { id: 'COMPANY', label: 'Logistics companies' }
];

/** Which help the signed-in person should see first. */
export function audienceForRole(role: UserRole | undefined | null): HelpAudience {
  switch (role) {
    case 'VENDOR':
      return 'VENDOR';
    case 'BRANCH_MANAGER':
      return 'STAFF';
    case 'RIDER':
      return 'RIDER';
    case 'LOGISTICS_COMPANY':
      return 'COMPANY';
    default:
      return 'CONSUMER';
  }
}

export const isHelpAudience = (v: string | null | undefined): v is HelpAudience =>
  v === 'ALL' || HELP_AUDIENCES.some((a) => a.id === v);

export type HelpBlock =
  | { type: 'h'; text: string }
  | { type: 'p'; text: string }
  | { type: 'ul'; items: string[] }
  | { type: 'ol'; items: string[] };

/** Article body → blocks. Same tiny format on every client: "## ", "- ", "1. ", blank line, **bold**. */
export function parseHelpBody(body: string): HelpBlock[] {
  const blocks: HelpBlock[] = [];
  let para: string[] = [];
  const flush = () => {
    if (para.length) blocks.push({ type: 'p', text: para.join(' ') });
    para = [];
  };
  for (const raw of body.replace(/\r/g, '').split('\n')) {
    const line = raw.trim();
    if (!line) {
      flush();
      continue;
    }
    const h = /^#{1,3}\s+(.*)$/.exec(line);
    const ul = /^[-*]\s+(.*)$/.exec(line);
    const ol = /^\d+\.\s+(.*)$/.exec(line);
    if (h) {
      flush();
      blocks.push({ type: 'h', text: h[1] });
    } else if (ul || ol) {
      flush();
      const kind = ul ? 'ul' : 'ol';
      const last = blocks[blocks.length - 1];
      const text = (ul ?? ol)![1];
      if (last && last.type === kind) last.items.push(text);
      else blocks.push({ type: kind, items: [text] });
    } else {
      para.push(line);
    }
  }
  flush();
  return blocks;
}

/** Splits a line on **bold** markers. Odd parts are bold. */
export const boldParts = (text: string): { text: string; bold: boolean }[] =>
  text.split('**').map((t, i) => ({ text: t, bold: i % 2 === 1 })).filter((p) => p.text);
