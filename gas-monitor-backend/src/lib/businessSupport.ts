import { TicketCategory } from '@prisma/client';
import { z } from 'zod';
import { prisma } from './prisma';
import { createTicket } from './tickets';
import { sendExpoPush } from './expoPush';
import type { VendorActor } from './vendorAccess';

/**
 * Business support inbox (vendor staff roles, step 3): a business talks to the 4FG team
 * from its dashboard. The owner and staff with "Contact 4FG support" (`support.tickets`)
 * open tickets, read the thread and reply; 4FG answers from the admin Support inbox.
 *
 * Every ticket of the business is visible to all of them (it is the business's
 * conversation with 4FG, not one branch's). An order can be named only if the person may
 * act on it (their business and branches). Internal admin notes never leave the admin
 * panel. Tickets the platform opens itself (refunds) are not shown here: they have no
 * vendorId.
 */

export class SupportError extends Error {
  constructor(message: string, public status: number, public code: string) {
    super(message);
  }
}

/** What a business may file under. VENDOR reads as "Listings and my business". */
// Data framework §15 adds accessory, service, safety and measurement concerns.
export const BUSINESS_CATEGORIES = ['ORDER', 'PAYMENT', 'DELIVERY', 'ACCOUNT', 'VENDOR', 'ACCESSORY', 'SERVICE', 'SAFETY', 'DEVICE', 'MEASUREMENT', 'OTHER'] as const satisfies readonly TicketCategory[];

export const newTicketSchema = z.object({
  subject: z.string().trim().min(4, 'Give it a short subject').max(120),
  category: z.enum(BUSINESS_CATEGORIES).default('OTHER'),
  message: z.string().trim().min(10, 'Tell us a little more (at least 10 characters)').max(4000),
  orderId: z.string().uuid().optional()
});

export const replySchema = z.object({ body: z.string().trim().min(1, 'Write a message').max(4000) });

/**
 * How a 4FG agent is named to a business: their first name only, and plain "4FG support"
 * for the shared env login or the system (admin names and the panel's labels stay internal).
 */
export function agentName(m: { author: string; authorName: string; authorId?: string | null }): string {
  if (m.author === 'SYSTEM') return '4FG support';
  if (m.author !== 'ADMIN') return m.authorName;
  if (m.authorId === 'root' || /shared env login/i.test(m.authorName)) return '4FG support';
  return m.authorName.trim().split(/\s+/)[0] || '4FG support';
}

/** "Owner", or the staff role's name, for the admin inbox. */
export const capacityOf = (actor: VendorActor) => (actor.isOwner ? 'Owner' : actor.role?.name ?? 'Staff');

const LIST_SELECT = {
  id: true,
  number: true,
  subject: true,
  category: true,
  status: true,
  orderId: true,
  requesterName: true,
  openedByRole: true,
  createdAt: true,
  lastMessageAt: true,
  resolvedAt: true,
  firstResponseAt: true
} as const;

export function listTickets(vendorId: string, status?: 'open' | 'closed') {
  return prisma.ticket.findMany({
    where: {
      vendorId,
      ...(status === 'open' ? { status: { in: ['OPEN', 'PENDING'] } } : status === 'closed' ? { status: { in: ['RESOLVED', 'CLOSED'] } } : {})
    },
    select: LIST_SELECT,
    orderBy: { lastMessageAt: 'desc' },
    take: 200
  });
}

/** The ticket with its public thread, only if it belongs to this business. */
export async function getTicket(vendorId: string, id: string) {
  const ticket = await prisma.ticket.findFirst({
    where: { id, vendorId },
    select: {
      ...LIST_SELECT,
      messages: {
        where: { internal: false },
        select: { id: true, author: true, authorName: true, authorId: true, body: true, createdAt: true },
        orderBy: { createdAt: 'asc' }
      }
    }
  });
  if (!ticket) throw new SupportError('Ticket not found', 404, 'NOT_FOUND');
  return {
    ...ticket,
    // The person's own team writes as REQUESTER; 4FG's agents as ADMIN; the platform as SYSTEM.
    messages: ticket.messages.map(({ authorId: _id, ...m }) => ({
      ...m,
      authorName: agentName({ ...m, authorId: _id }),
      fromBusiness: m.author === 'REQUESTER'
    }))
  };
}

export async function openTicket(actor: VendorActor, input: z.infer<typeof newTicketSchema>) {
  if (input.orderId) {
    const order = await prisma.order.findFirst({
      where: {
        id: input.orderId,
        vendorId: actor.vendorId,
        ...(actor.branchIds === null ? {} : { branchId: { in: actor.branchIds } })
      },
      select: { id: true }
    });
    if (!order) throw new SupportError('That order is not one of yours', 400, 'BAD_ORDER');
  }
  const user = await prisma.user.findUnique({ where: { id: actor.userId }, select: { name: true, email: true } });
  if (!user) throw new SupportError('Account not found', 404, 'NOT_FOUND');
  const ticket = await createTicket({
    subject: input.subject,
    message: input.message,
    requesterName: user.name,
    requesterEmail: user.email,
    channel: 'BUSINESS',
    category: input.category,
    orderId: input.orderId ?? null,
    vendorId: actor.vendorId,
    openedByRole: capacityOf(actor)
  });
  return getTicket(actor.vendorId, ticket.id);
}

/** A reply from the business. Reopens a resolved ticket; a closed one stays closed. */
export async function replyToTicket(actor: VendorActor, id: string, body: string) {
  const ticket = await prisma.ticket.findFirst({ where: { id, vendorId: actor.vendorId }, select: { id: true, status: true } });
  if (!ticket) throw new SupportError('Ticket not found', 404, 'NOT_FOUND');
  if (ticket.status === 'CLOSED') throw new SupportError('This ticket is closed. Open a new one if you still need help.', 409, 'CLOSED');
  const user = await prisma.user.findUnique({ where: { id: actor.userId }, select: { name: true } });
  const now = new Date();
  await prisma.$transaction([
    prisma.ticketMessage.create({
      data: { ticketId: id, author: 'REQUESTER', authorName: user?.name ?? 'Business', authorId: actor.userId, body }
    }),
    // The ball is back with 4FG.
    prisma.ticket.update({ where: { id }, data: { status: 'OPEN', resolvedAt: null, lastMessageAt: now } })
  ]);
  return getTicket(actor.vendorId, id);
}

/**
 * Tell the business that 4FG answered: the person who opened the ticket and the owner,
 * in the app and by push (the reply email still goes to the requester as before).
 * Never throws: the reply itself is already saved.
 */
export async function notifyBusinessOfReply(ticket: { id: string; number: number; vendorId: string | null; requesterId: string | null }) {
  if (!ticket.vendorId) return;
  try {
    const vendor = await prisma.vendorProfile.findUnique({ where: { id: ticket.vendorId }, select: { userId: true } });
    const ids = [...new Set([ticket.requesterId, vendor?.userId].filter((x): x is string => !!x))];
    if (ids.length === 0) return;
    const title = `4FG support replied (#${ticket.number})`;
    const body = 'Open it to read the reply and answer.';
    await prisma.notification.createMany({ data: ids.map((userId) => ({ userId, title, body, kind: 'SUPPORT', refId: ticket.id })) });
    const tokens = await prisma.pushToken.findMany({ where: { userId: { in: ids }, user: { pushEnabled: true } }, select: { token: true } });
    if (tokens.length) await sendExpoPush(tokens, title, body, { kind: 'SUPPORT', ticketId: ticket.id }, 'support');
  } catch (err) {
    console.error('[support] could not notify the business', { ticket: ticket.number, err: (err as Error).message });
  }
}
