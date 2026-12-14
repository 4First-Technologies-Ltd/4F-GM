import { Request, Response } from 'express';
import { createHmac } from 'crypto';
import { safeEqual } from '../lib/security';
import { prisma } from '../lib/prisma';
import { PAYSTACK_SECRET } from '../lib/paystack';
import { applyTransferStatus } from '../lib/payouts';
import { applyRiderTransferStatus } from '../lib/riderPayouts';
import { confirmOrder } from '../lib/orderPayment';
import { verifySubscriptionPayment } from '../lib/subscriptions';
import { verifyServicePayment } from '../lib/services';
import { verifyTopUp } from '../lib/deliveryNegotiation';

// Mounted separately in app.ts with express.raw() so the exact request bytes
// are available for HMAC verification — do not run through express.json().
export async function paystackWebhookHandler(req: Request, res: Response) {
  const signature = req.headers['x-paystack-signature'];
  const rawBody = (req.body as Buffer).toString('utf8');

  if (!signature || typeof signature !== 'string') {
    return res.status(400).send('Missing signature');
  }

  const hash = createHmac('sha512', PAYSTACK_SECRET).update(rawBody).digest('hex');
  if (!safeEqual(hash, signature)) {
    return res.status(400).send('Bad signature');
  }

  const event = JSON.parse(rawBody) as {
    event: string;
    data: { reference: string; status: string; transfer_code?: string; reason?: string };
  };

  // Subscription payments (lib/subscriptions.ts). The payload only names the invoice: it is
  // applied after verifying with Paystack, and only once whoever gets there first.
  if (event.event === 'charge.success' && event.data.reference?.startsWith('SUB-')) {
    try {
      await verifySubscriptionPayment(event.data.reference);
    } catch (err) {
      console.warn('[webhook] subscription payment not applied yet', { reference: event.data.reference, err: (err as Error).message });
    }
    return res.status(200).send('OK');
  }

  // Service call-out fees (lib/services.ts): verified with the gateway before anything moves.
  if (event.event === 'charge.success' && event.data.reference?.startsWith('SVC-')) {
    try {
      await verifyServicePayment(event.data.reference);
    } catch (err) {
      console.warn('[webhook] service payment not applied yet', { reference: event.data.reference, err: (err as Error).message });
    }
    return res.status(200).send('OK');
  }

  // Delivery fare top-ups (lib/deliveryNegotiation.ts): verified with the gateway, applied once.
  if (event.event === 'charge.success' && event.data.reference?.startsWith('DLV-')) {
    try {
      await verifyTopUp(event.data.reference);
    } catch (err) {
      console.warn('[webhook] delivery top-up not applied yet', { reference: event.data.reference, err: (err as Error).message });
    }
    return res.status(200).send('OK');
  }

  if (event.event === 'charge.success') {
    const order = await prisma.order.findFirst({
      where: { paystackRef: event.data.reference, status: 'PENDING' },
      select: { id: true }
    });
    if (order) await confirmOrder(order.id, event.data.status);
  }

  // Vendor payout outcomes. applyTransferStatus is idempotent, so Paystack's
  // retries of the same event are harmless.
  if (event.event === 'transfer.success' || event.event === 'transfer.failed' || event.event === 'transfer.reversed') {
    const outcome = event.event.replace('transfer.', '');
    const payout = await prisma.payout.findUnique({ where: { reference: event.data.reference } });
    if (payout) {
      await applyTransferStatus(payout.id, outcome, event.data.transfer_code, event.data.reason);
    } else {
      // Not a vendor payout: it may be a rider's delivery pay.
      const riderEarning = await prisma.riderEarning.findUnique({ where: { reference: event.data.reference } });
      if (riderEarning) {
        await applyRiderTransferStatus(riderEarning.id, outcome, event.data.transfer_code, event.data.reason);
      }
    }
  }

  return res.status(200).send('OK');
}
