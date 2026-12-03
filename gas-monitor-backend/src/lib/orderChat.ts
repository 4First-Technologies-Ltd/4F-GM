import { z } from 'zod';
import type { OrderStatus } from '@prisma/client';
import { prisma } from './prisma';
import { haversineKm, notifyUsers, shortId } from './dispatch';

/**
 * Customer–rider chat and live delivery tracking (GoBuyMe's message controller and rider
 * GPS, adapted to polling: 4FG has no Socket.io).
 *
 * Chat is open only while a rider has the order and it is not finished (ACCEPTED with a
 * rider, or OUT_FOR_DELIVERY). Both sides read the whole thread; a new message is pushed
 * to the other side. Messages are deleted after CHAT_RETENTION_DAYS (lib/retention.ts).
 *
 * Tracking shows the customer where their rider is, but only during their own delivery
 * (from pickup to door): never before the rider collects the gas, never after.
 */

export const CHAT_OPEN: OrderStatus[] = ['ACCEPTED', 'OUT_FOR_DELIVERY'];
export const messageSchema = z.object({ body: z.string().trim().min(1, 'Write a message').max(500, 'Keep it under 500 characters') });

export class ChatError extends Error {
  constructor(
    message: string,
    readonly status = 400
  ) {
    super(message);
  }
}

type Side = 'CUSTOMER' | 'RIDER';

/** The order, if this user is its customer or its rider; and which side they are. */
async function access(orderId: string, userId: string, side: Side) {
  const order = await prisma.order.findUnique({
    where: { id: orderId },
    select: {
      id: true,
      status: true,
      consumerId: true,
      riderId: true,
      rider: { select: { userId: true } }
    }
  });
  if (!order) throw new ChatError('Order not found', 404);
  const mine = side === 'CUSTOMER' ? order.consumerId === userId : order.rider?.userId === userId;
  if (!mine) throw new ChatError('Order not found', 404);
  return order;
}

export async function listMessages(orderId: string, userId: string, side: Side) {
  const order = await access(orderId, userId, side);
  const messages = await prisma.orderMessage.findMany({
    where: { orderId },
    select: { id: true, senderRole: true, body: true, readAt: true, createdAt: true },
    orderBy: { createdAt: 'asc' },
    take: 200
  });
  // Messages from the other side are now read.
  await prisma.orderMessage.updateMany({
    where: { orderId, readAt: null, senderRole: side === 'CUSTOMER' ? 'RIDER' : 'CUSTOMER' },
    data: { readAt: new Date() }
  });
  return { open: !!order.riderId && CHAT_OPEN.includes(order.status), messages };
}

export async function sendMessage(orderId: string, userId: string, side: Side, body: string) {
  const order = await access(orderId, userId, side);
  if (!order.riderId || !CHAT_OPEN.includes(order.status)) {
    throw new ChatError('Chat is open while a rider is on the way with your order', 409);
  }
  const message = await prisma.orderMessage.create({
    data: { orderId, senderId: userId, senderRole: side, body },
    select: { id: true, senderRole: true, body: true, readAt: true, createdAt: true }
  });
  const to = side === 'CUSTOMER' ? order.rider?.userId : order.consumerId;
  if (to) {
    await notifyUsers(
      [to],
      side === 'CUSTOMER' ? `Message from the customer (${shortId(orderId)})` : 'Message from your rider',
      body.length > 120 ? `${body.slice(0, 117)}…` : body,
      orderId
    );
  }
  return message;
}

/** Where the customer's rider is, during their delivery only. */
export async function trackingFor(orderId: string, consumerId: string, now = new Date()) {
  const order = await prisma.order.findFirst({
    where: { id: orderId, consumerId },
    select: {
      status: true,
      pickedUpAt: true,
      rider: { select: { lat: true, lng: true, lastSeenAt: true, vehicleType: true, user: { select: { name: true } } } },
      branch: { select: { lat: true, lng: true, name: true } }
    }
  });
  if (!order) throw new ChatError('Order not found', 404);
  if (order.status !== 'OUT_FOR_DELIVERY' || !order.rider) return { live: false as const, status: order.status };
  const r = order.rider;
  const fresh = !!r.lastSeenAt && now.getTime() - r.lastSeenAt.getTime() < 15 * 60_000;
  const has = r.lat != null && r.lng != null && fresh;
  return {
    live: true as const,
    status: order.status,
    rider: { name: r.user.name.split(/\s+/)[0], vehicleType: r.vehicleType },
    position: has ? { lat: r.lat!, lng: r.lng!, at: r.lastSeenAt } : null,
    kmFromPickup:
      has && order.branch?.lat != null && order.branch?.lng != null
        ? Math.round(haversineKm({ lat: r.lat!, lng: r.lng! }, { lat: order.branch.lat, lng: order.branch.lng }) * 10) / 10
        : null,
    pickedUpAt: order.pickedUpAt
  };
}
