import { prisma } from './prisma';
import { sendTelegram } from './opsBriefing';

/**
 * Support first-response alerts (GoBuyMe's ticketSlaJob). Breaches used to be worked out
 * only when someone opened the inbox; now an open ticket that passes its first-response
 * deadline (`slaDueAt`, from SLA_HOURS in lib/tickets.ts) with no reply is posted to the
 * ops Telegram chat once. The claim is a compare-and-set on `slaAlertedAt`, so only one
 * instance posts. The post carries the ticket number, priority and category, never the
 * subject or the customer's details. TICKET_SLA_ALERTS_ENABLED=false turns it off.
 */
export async function runTicketSlaAlerts(now = new Date()): Promise<number> {
  const due = await prisma.ticket.findMany({
    where: { status: { in: ['OPEN', 'PENDING'] }, firstResponseAt: null, slaAlertedAt: null, slaDueAt: { lt: now } },
    select: { id: true, number: true, priority: true, category: true, slaDueAt: true, assigneeName: true },
    orderBy: { slaDueAt: 'asc' },
    take: 50
  });
  const lines: string[] = [];
  for (const t of due) {
    const { count } = await prisma.ticket.updateMany({ where: { id: t.id, slaAlertedAt: null }, data: { slaAlertedAt: now } });
    if (count === 0) continue;
    const late = Math.round((now.getTime() - t.slaDueAt.getTime()) / 60_000);
    const who = t.assigneeName ? t.assigneeName.replace(/[<>&]/g, '') : 'unassigned';
    lines.push(`⏰ Ticket <b>#${t.number}</b> (${t.priority}, ${t.category.toLowerCase()}) has no reply, ${late} min past its deadline · ${who}`);
  }
  if (lines.length) {
    const base = (process.env.ADMIN_PANEL_URL ?? 'https://4fgmpanel.4fgmonitor.com').replace(/\/$/, '');
    const problem = await sendTelegram([...lines, `${base}/dashboard/support`].join('\n'));
    if (problem) console.warn('[ticket-sla]', problem);
  }
  return lines.length;
}

let running = false;

export function startTicketSlaAlerts(): void {
  if (process.env.TICKET_SLA_ALERTS_ENABLED === 'false') return;
  if (!process.env.TELEGRAM_BOT_TOKEN || !process.env.TELEGRAM_CHAT_ID) return;
  setInterval(async () => {
    if (running) return;
    running = true;
    try {
      await runTicketSlaAlerts();
    } catch (err) {
      console.error('[ticket-sla] pass failed', err);
    } finally {
      running = false;
    }
  }, 5 * 60_000).unref();
}
