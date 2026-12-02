import { randomBytes } from 'crypto';
import type { Lead, LeadStage, LeadType, OutreachChannel, Prisma } from '@prisma/client';
import { prisma } from './prisma';
import { nigerianMobile } from './phone';
import { sendSms, smsConfigured } from './sms';
import { EMAIL_FROM, getClient } from './email';

/**
 * Lead broadcasts (GoBuyMe's leadBroadcast.service + outreach.ts): staff-confirmed bulk SMS
 * (Termii) or email (Resend) to pipeline leads. A super admin previews, then sends.
 *
 * Safeguards kept from GoBuyMe:
 *  - every message carries an opt-out link (/api/outreach/stop/<code>);
 *  - OutreachSuppression is keyed by phone/email, so an opt-out survives the lead being
 *    deleted and the business being found again;
 *  - per-lead frequency cap (LEAD_BROADCAST_FREQUENCY_CAP_HOURS, default 168);
 *  - per-channel daily caps (LEAD_SMS_DAILY_CAP 200, LEAD_EMAIL_DAILY_CAP 500);
 *  - eligibility re-checked at send time; SMS only to Nigerian mobiles, at most 2 pages;
 *  - WON and LOST leads, and leads that are already customers, are never included.
 * Termii cannot receive replies, so "reply STOP" is never offered.
 */

export const LIMITS = { smsBody: 240, emailBody: 2000, emailSubject: 120, maxSmsPages: 2 };

const envInt = (name: string, fallback: number) => {
  const n = Number(process.env[name]);
  return Number.isFinite(n) && n > 0 ? n : fallback;
};
export const frequencyCapHours = () => envInt('LEAD_BROADCAST_FREQUENCY_CAP_HOURS', 168);
export const dailyCapFor = (channel: OutreachChannel) =>
  channel === 'SMS' ? envInt('LEAD_SMS_DAILY_CAP', 200) : envInt('LEAD_EMAIL_DAILY_CAP', 500);

export interface Audience {
  stages?: LeadStage[];
  types?: LeadType[];
  leadIds?: string[];
}

const apiBase = () => (process.env.API_PUBLIC_URL ?? 'https://ugo.4fgmonitor.com').replace(/\/+$/, '');
export const stopLink = (code: string) => `${apiBase()}/api/outreach/stop/${code}`;

/** SMS pages: 160 GSM characters (153 when split), 70 (67) with any non-GSM character. */
export function smsPages(text: string): number {
  const unicode = /[^\x20-\x7E\n\r£¥èéùìòÇØøÅå]/.test(text);
  const single = unicode ? 70 : 160;
  const multi = unicode ? 67 : 153;
  return text.length <= single ? 1 : Math.ceil(text.length / multi);
}

/** {name} and {contact} are replaced with the lead's business and contact names. */
export function personalise(text: string, lead: Pick<Lead, 'name' | 'contactName'>): string {
  return text.replace(/\{name\}/g, lead.name).replace(/\{contact\}/g, lead.contactName || lead.name);
}

export function composeSms(body: string, lead: Pick<Lead, 'name' | 'contactName'>, code: string): string {
  return `${personalise(body, lead)} Stop: ${stopLink(code)}`;
}

export const suppressionKey = (channel: OutreachChannel, value: string) =>
  channel === 'SMS' ? `SMS:${nigerianMobile(value) ?? value}` : `EMAIL:${value.trim().toLowerCase()}`;

/** Pure rule, tested: why a lead cannot get this broadcast, or null. */
export function skipReason(
  lead: Pick<Lead, 'stage' | 'phone' | 'email' | 'optedOutAt' | 'lastOutreachAt' | 'convertedUserId'>,
  channel: OutreachChannel,
  ctx: { suppressed: Set<string>; now: Date; capHours: number }
): string | null {
  if (lead.optedOutAt) return 'Opted out';
  if (lead.stage === 'WON' || lead.stage === 'LOST' || lead.convertedUserId) return 'Won or lost';
  if (lead.lastOutreachAt && ctx.now.getTime() - lead.lastOutreachAt.getTime() < ctx.capHours * 3_600_000) return 'Messaged recently';
  if (channel === 'SMS') {
    const n = nigerianMobile(lead.phone);
    if (!n) return 'No mobile number';
    if (ctx.suppressed.has(`SMS:${n}`)) return 'Opted out';
  } else {
    if (!lead.email || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(lead.email)) return 'No email address';
    if (ctx.suppressed.has(`EMAIL:${lead.email.toLowerCase()}`)) return 'Opted out';
  }
  return null;
}

function audienceWhere(a: Audience): Prisma.LeadWhereInput {
  return {
    ...(a.leadIds?.length ? { id: { in: a.leadIds } } : {}),
    ...(a.stages?.length ? { stage: { in: a.stages } } : { stage: { notIn: ['WON', 'LOST'] } }),
    ...(a.types?.length ? { type: { in: a.types } } : {})
  };
}

export function messageProblem(channel: OutreachChannel, body: string, subject?: string | null): string | null {
  if (!body.trim()) return 'Write the message';
  if (channel === 'SMS') {
    if (body.length > LIMITS.smsBody) return `Keep SMS under ${LIMITS.smsBody} characters`;
    const sample = composeSms(body, { name: 'A typical business name', contactName: null }, 'XXXXXXXXXX');
    if (smsPages(sample) > LIMITS.maxSmsPages) return `With the opt-out link this is over ${LIMITS.maxSmsPages} SMS pages: shorten it`;
  } else {
    if (!subject?.trim()) return 'Give the email a subject';
    if (subject.length > LIMITS.emailSubject) return 'The subject is too long';
    if (body.length > LIMITS.emailBody) return `Keep the email under ${LIMITS.emailBody} characters`;
  }
  return null;
}

/** Who would get it and who would be skipped (and why), before sending. */
export async function previewBroadcast(channel: OutreachChannel, audience: Audience, now = new Date()) {
  const leads = await prisma.lead.findMany({ where: audienceWhere(audience), take: 2000 });
  const suppressed = new Set((await prisma.outreachSuppression.findMany({ select: { key: true } })).map((s) => s.key));
  const reasons: Record<string, number> = {};
  const eligible: Lead[] = [];
  for (const lead of leads) {
    const r = skipReason(lead, channel, { suppressed, now, capHours: frequencyCapHours() });
    if (r) reasons[r] = (reasons[r] ?? 0) + 1;
    else eligible.push(lead);
  }
  const since = new Date(now.getTime() - 24 * 3_600_000);
  const sentToday = await prisma.leadBroadcastRecipient.count({
    where: { status: 'SENT', createdAt: { gte: since }, broadcast: { channel } }
  });
  const room = Math.max(0, dailyCapFor(channel) - sentToday);
  if (eligible.length > room) reasons['Over today\'s limit'] = eligible.length - room;
  return { matched: leads.length, eligible: eligible.slice(0, room), skipReasons: reasons, dailyRoom: room };
}

const newStopCode = () => randomBytes(8).toString('base64url').slice(0, 10);

async function ensureStopCode(lead: Lead): Promise<string> {
  if (lead.stopCode) return lead.stopCode;
  for (let i = 0; i < 4; i++) {
    const code = newStopCode();
    try {
      const { count } = await prisma.lead.updateMany({ where: { id: lead.id, stopCode: null }, data: { stopCode: code } });
      if (count) return code;
      return (await prisma.lead.findUnique({ where: { id: lead.id }, select: { stopCode: true } }))!.stopCode!;
    } catch (err) {
      if ((err as { code?: string }).code !== 'P2002') throw err;
    }
  }
  throw new Error('Could not create an opt-out code');
}

const esc = (s: string) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');

async function sendOne(channel: OutreachChannel, lead: Lead, body: string, subject: string | null): Promise<boolean> {
  const code = await ensureStopCode(lead);
  if (channel === 'SMS') return sendSms(lead.phone!, composeSms(body, lead, code), 'generic');
  const resend = getClient();
  if (!resend) return false;
  const link = stopLink(code);
  const text = personalise(body, lead);
  const { error } = await resend.emails.send({
    from: EMAIL_FROM,
    to: lead.email!,
    subject: personalise(subject ?? '', lead),
    headers: { 'List-Unsubscribe': `<${link}>` },
    text: `${text}\n\nDon't want to hear from 4FG again? ${link}`,
    html: `<div style="font-family:-apple-system,Arial,sans-serif;max-width:560px;margin:0 auto;padding:24px;">
${esc(text).replace(/\n/g, '<br>')}
<p style="font-size:12px;color:#888;margin-top:32px;">You are receiving this because your business is listed publicly. <a href="${esc(link)}">Don't contact me again</a>.</p></div>`
  });
  return !error;
}

/** Starts a broadcast and sends it in the background. Returns the broadcast row. */
export async function startBroadcast(input: {
  channel: OutreachChannel;
  subject?: string | null;
  body: string;
  audience: Audience;
  createdById: string;
  createdByName: string;
}) {
  if (input.channel === 'SMS' && !smsConfigured()) throw new Error('SMS is not set up (TERMII_API_KEY / TERMII_SENDER_ID).');
  if (input.channel === 'EMAIL' && !getClient()) throw new Error('Email is not set up (RESEND_API_KEY).');
  const preview = await previewBroadcast(input.channel, input.audience);
  const broadcast = await prisma.leadBroadcast.create({
    data: {
      channel: input.channel,
      subject: input.subject ?? null,
      body: input.body,
      audience: input.audience as Prisma.InputJsonValue,
      total: preview.eligible.length,
      skipped: preview.matched - preview.eligible.length,
      skipReasons: preview.skipReasons,
      createdById: input.createdById,
      createdByName: input.createdByName
    }
  });
  void runBroadcast(broadcast.id, preview.eligible.map((l) => l.id));
  return broadcast;
}

/** Sends one by one, re-checking each lead first (an opt-out can arrive mid-send). */
export async function runBroadcast(broadcastId: string, leadIds: string[]): Promise<void> {
  const b = await prisma.leadBroadcast.findUnique({ where: { id: broadcastId } });
  if (!b) return;
  let sent = 0;
  let failed = 0;
  let skipped = 0;
  try {
    for (const id of leadIds) {
      const lead = await prisma.lead.findUnique({ where: { id } });
      if (!lead) continue;
      const suppressed = new Set(
        (await prisma.outreachSuppression.findMany({
          where: { key: { in: [lead.phone ? suppressionKey('SMS', lead.phone) : '', lead.email ? suppressionKey('EMAIL', lead.email) : ''] } },
          select: { key: true }
        })).map((s) => s.key)
      );
      const reason = skipReason(lead, b.channel, { suppressed, now: new Date(), capHours: frequencyCapHours() });
      if (reason) {
        skipped++;
        await prisma.leadBroadcastRecipient.create({ data: { broadcastId, leadId: id, status: 'SKIPPED', reason } });
        continue;
      }
      const ok = await sendOne(b.channel, lead, b.body, b.subject).catch(() => false);
      await prisma.leadBroadcastRecipient.create({ data: { broadcastId, leadId: id, status: ok ? 'SENT' : 'FAILED' } });
      if (ok) {
        sent++;
        await prisma.lead.update({ where: { id }, data: { lastOutreachAt: new Date() } });
        await prisma.leadActivity.create({
          data: { leadId: id, type: 'MESSAGE', body: `Lead broadcast (${b.channel.toLowerCase()}) sent`, authorName: b.createdByName }
        });
      } else failed++;
      if (sent % 20 === 0) {
        await prisma.leadBroadcast.update({ where: { id: broadcastId }, data: { sent, failed, skipped: b.skipped + skipped } });
      }
      await new Promise((r) => setTimeout(r, b.channel === 'SMS' ? 300 : 150));
    }
    await prisma.leadBroadcast.update({
      where: { id: broadcastId },
      data: { sent, failed, skipped: b.skipped + skipped, status: 'SENT', finishedAt: new Date() }
    });
  } catch (err) {
    console.error('[lead-broadcast] failed', { broadcastId, err });
    await prisma.leadBroadcast
      .update({ where: { id: broadcastId }, data: { sent, failed, status: 'FAILED', finishedAt: new Date() } })
      .catch(() => {});
  }
}

/** The lead clicked "stop": mark the lead and suppress its phone and email for good. */
export async function optOut(code: string): Promise<boolean> {
  const lead = await prisma.lead.findUnique({ where: { stopCode: code } });
  if (!lead) return false;
  await prisma.lead.update({ where: { id: lead.id }, data: { optedOutAt: lead.optedOutAt ?? new Date() } });
  const keys = [lead.phone ? suppressionKey('SMS', lead.phone) : null, lead.email ? suppressionKey('EMAIL', lead.email) : null].filter(
    (k): k is string => !!k
  );
  for (const key of keys) {
    await prisma.outreachSuppression.upsert({ where: { key }, create: { key, reason: 'Opted out from a lead message' }, update: {} });
  }
  await prisma.leadActivity.create({ data: { leadId: lead.id, type: 'NOTE', body: 'Opted out of messages (stop link).', authorName: 'System' } });
  return true;
}
