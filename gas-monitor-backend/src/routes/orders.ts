import { Router, type Response } from 'express';
import { ProductReviewError, productReviewSchema, submitProductReviews } from '../lib/productReviews';
import { randomUUID } from 'crypto';
import { z } from 'zod';
import bcrypt from 'bcryptjs';
import { prisma } from '../lib/prisma';
import { requireAuth } from '../middleware/requireAuth';
import { CALLBACK_URL } from '../lib/paystack';
import { planVendorSplit } from '../lib/settlement';
import { confirmOrder } from '../lib/orderPayment';
import { newDeliveryPin } from '../lib/dispatch';
import { isReviewerEmail } from '../lib/reviewAccess';
import { applyDiscounts, type Discounted } from '../lib/discounts';
import { PromoError } from '../lib/promos';
import { reviewSchema, ReviewError, submitReview } from '../lib/reviews';
import { ChatError, listMessages, messageSchema, sendMessage, trackingFor } from '../lib/orderChat';
import { chatLimiter } from '../lib/security';
import { refundFreeDeliveryCredit, useFreeDeliveryCredit } from '../lib/referrals';
import { fareColumns } from '../lib/deliveryNegotiation';
import { getOrCreateSettings } from '../lib/settings';
import {
  GatewayError,
  defaultGateway,
  enabledGateways,
  getGateway,
  resolveGateway,
  type PaymentGateway,
  type StartedPayment
} from '../lib/gateways';
import { asyncHandler } from '../lib/asyncHandler';
import {
  MAX_CART_LINES,
  MAX_ORDER_QUANTITY,
  PLATFORM_PRODUCTS,
  PricingError,
  lineOf,
  priceCart,
  priceListingOrder,
  pricePlatformOrder,
  type PlatformProduct,
  type PricedLine,
  type PricedOrder
} from '../lib/pricing';
import { feeFor, pricingSnapshot, publicQuote, quoteDelivery, withDeliveryFee, type DeliveryQuote } from '../lib/deliveryPricing';

const router = Router();

router.get(
  '/',
  requireAuth,
  asyncHandler(async (req, res) => {
    const orders = await prisma.order.findMany({
      where: { consumerId: req.user!.sub },
      orderBy: { createdAt: 'desc' },
      include: {
        vendor: { select: { businessName: true, businessAddress: true } },
        rider: { select: { phone: true, user: { select: { name: true } } } },
        review: { select: { vendorRating: true, riderRating: true, comment: true, createdAt: true } },
        // The customer's product ratings on this order (accessories).
        productReviews: { select: { listingId: true, rating: true, comment: true, createdAt: true } },
        // Cart lines (empty for orders placed before carts).
        items: { select: { id: true, listingId: true, kind: true, label: true, quantity: true, unitPrice: true, lineTotal: true, swap: true }, orderBy: { createdAt: 'asc' } }
      }
    });
    return res.json({ orders });
  })
);

// Public: checkout shows a picker only when more than one gateway is enabled.
// Declared before '/:id' so it is not read as an order id.
router.get('/payment-providers', (_req, res) => {
  return res.json({
    default: defaultGateway().id,
    providers: enabledGateways().map((g) => ({ id: g.id, label: g.label }))
  });
});

router.get(
  '/:id',
  requireAuth,
  asyncHandler(async (req, res) => {
    const { id } = req.params;

    const order = await prisma.order.findFirst({
      where: { id, consumerId: req.user!.sub },
      include: {
        vendor: { select: { businessName: true, businessAddress: true } },
        rider: { select: { phone: true, user: { select: { name: true } } } },
        review: { select: { vendorRating: true, riderRating: true, comment: true, createdAt: true } },
        // The customer's product ratings on this order (accessories).
        productReviews: { select: { listingId: true, rating: true, comment: true, createdAt: true } },
        // Cart lines (empty for orders placed before carts).
        items: { select: { id: true, listingId: true, kind: true, label: true, quantity: true, unitPrice: true, lineTotal: true, swap: true }, orderBy: { createdAt: 'asc' } }
      }
    });
    if (!order) {
      return res.status(404).json({ error: 'Order not found' });
    }
    return res.json({ order });
  })
);

// Chat with the rider while they have the order (lib/orderChat.ts).
router.get(
  '/:id/messages',
  requireAuth,
  asyncHandler(async (req, res) => {
    try {
      return res.json(await listMessages(req.params.id, req.user!.sub, 'CUSTOMER'));
    } catch (err) {
      if (err instanceof ChatError) return res.status(err.status).json({ error: err.message });
      throw err;
    }
  })
);

router.post(
  '/:id/messages',
  requireAuth,
  chatLimiter,
  asyncHandler(async (req, res) => {
    const parsed = messageSchema.safeParse(req.body);
    if (!parsed.success) return res.status(400).json({ error: parsed.error.issues[0].message });
    try {
      return res.status(201).json({ message: await sendMessage(req.params.id, req.user!.sub, 'CUSTOMER', parsed.data.body) });
    } catch (err) {
      if (err instanceof ChatError) return res.status(err.status).json({ error: err.message });
      throw err;
    }
  })
);

// Where the rider is, while they bring this customer's order.
router.get(
  '/:id/tracking',
  requireAuth,
  asyncHandler(async (req, res) => {
    try {
      return res.json(await trackingFor(req.params.id, req.user!.sub));
    } catch (err) {
      if (err instanceof ChatError) return res.status(err.status).json({ error: err.message });
      throw err;
    }
  })
);

// Rate a delivered order: the supplier (required) and the rider (optional). Once per order.
router.post(
  '/:id/review',
  requireAuth,
  asyncHandler(async (req, res) => {
    const parsed = reviewSchema.safeParse(req.body);
    if (!parsed.success) return res.status(400).json({ error: parsed.error.issues[0].message });
    try {
      const review = await submitReview(req.user!.sub, req.params.id, parsed.data);
      return res.status(201).json({ review: { vendorRating: review.vendorRating, riderRating: review.riderRating, comment: review.comment, createdAt: review.createdAt } });
    } catch (err) {
      if (err instanceof ReviewError) return res.status(err.status).json({ error: err.message, code: err.code });
      throw err;
    }
  })
);

/** Ratings for the accessories in a delivered order (lib/productReviews.ts). */
router.post(
  '/:id/product-reviews',
  requireAuth,
  asyncHandler(async (req, res) => {
    const parsed = productReviewSchema.safeParse(req.body);
    if (!parsed.success) return res.status(400).json({ error: parsed.error.issues[0].message });
    try {
      const saved = await submitProductReviews(req.user!.sub, req.params.id, parsed.data);
      return res.status(201).json({ saved });
    } catch (err) {
      if (err instanceof ProductReviewError) return res.status(err.status).json({ error: err.message, code: err.code });
      throw err;
    }
  })
);

/**
 * What is being bought. Marketplace listings (`listingId`) and platform
 * products (`product`) are priced on the server and any client total is
 * ignored. Orders with neither come from older clients (the mobile app's
 * built-in supplier list) and still carry their own name and total.
 */
const orderItemShape = {
  listingId: z.string().uuid().optional(),
  product: z.enum(Object.keys(PLATFORM_PRODUCTS) as [PlatformProduct, ...PlatformProduct[]]).optional(),
  supplierName: z.string().min(1).optional(),
  totalAmount: z.number().positive().optional(),
  // Required for a single item; a cart sends `items` instead.
  cylinderSize: z.string().min(1).optional(),
  /** With cylinderSize "Loose": how much gas, by weight (kg) or by money (naira). Exactly one. */
  looseKg: z.number().positive().optional(),
  looseAmount: z.number().int().positive().optional(),
  /** A cylinder swap: hand back an empty of the same size, get a full one (listing must offer it). */
  swap: z.boolean().optional(),
  quantity: z.number().int().min(1).max(MAX_ORDER_QUANTITY, `You can order at most ${MAX_ORDER_QUANTITY} at a time`).optional(),
  /** A cart: several listings from ONE supplier branch, one delivery (lib/pricing.ts priceCart). */
  items: z
    .array(
      z.object({
        listingId: z.string().uuid(),
        cylinderSize: z.string().min(1),
        quantity: z.number().int().min(1).max(MAX_ORDER_QUANTITY, `You can order at most ${MAX_ORDER_QUANTITY} of an item`),
        looseKg: z.number().positive().optional(),
        looseAmount: z.number().int().positive().optional(),
        swap: z.boolean().optional()
      })
    )
    .min(1, 'Your cart is empty')
    .max(MAX_CART_LINES, `A cart can hold up to ${MAX_CART_LINES} items`)
    .optional(),
  deliveryAddress: z.string().min(5),
  /** Where the delivery goes (device location or the saved address's). Omitted: the address text is geocoded. */
  deliveryLat: z.number().min(-90).max(90).optional(),
  deliveryLng: z.number().min(-180).max(180).optional(),
  /** The customer's delivery fare offer, whole naira, between the quote's minimum and maximum. Omitted: the minimum. */
  deliveryOffer: z.number().int().positive().optional(),
  /** Open bidding: OFFER (default) = riders see the customer's fare; OPEN = riders name their price (the minimum is paid now). */
  fareMode: z.enum(['OFFER', 'OPEN']).optional(),
  /** OFFER only: the first rider to accept the fare takes the job (default true; old apps rely on it). */
  autoAcceptRider: z.boolean().optional(),
  /** The gateway the customer chose (see GET /payment-providers). Omitted by older clients: the default is used. */
  paymentProvider: z.string().optional(),
  /** A promo code (lib/promos.ts). Signed-in checkout only. */
  promoCode: z.string().trim().max(30).optional(),
  /** Use one referral free-delivery credit (lib/referrals.ts). Signed-in checkout only. */
  useFreeDelivery: z.boolean().optional()
};

type OrderItem = z.infer<z.ZodObject<typeof orderItemShape>>;

function checkOrderItem(item: OrderItem, ctx: z.RefinementCtx) {
  if (item.items) {
    if (item.listingId || item.product) ctx.addIssue({ code: 'custom', message: 'Send either a cart (items) or a single item, not both' });
    return;
  }
  if (!item.cylinderSize || item.quantity == null) {
    ctx.addIssue({ code: 'custom', message: 'cylinderSize and quantity are required' });
    return;
  }
  if (item.swap && !item.listingId) {
    ctx.addIssue({ code: 'custom', message: 'A cylinder swap is ordered from a supplier listing' });
  } else if (item.listingId && item.product) {
    ctx.addIssue({ code: 'custom', message: 'Order either a listing or a product, not both' });
  } else if (!item.listingId && !item.product) {
    // Client-priced orders let a modified app pay any amount it likes. Kept only
    // as an explicit, temporary escape hatch for old builds.
    if (process.env.ALLOW_CLIENT_PRICED_ORDERS !== 'true') {
      ctx.addIssue({ code: 'custom', message: 'Please update the app to place orders' });
    } else if (!item.supplierName || item.totalAmount == null) {
      ctx.addIssue({ code: 'custom', message: 'supplierName and totalAmount are required' });
    }
  }
}

/** A priced order with its delivery fare (vendor orders; platform products keep their fixed fee). */
type Priced = PricedOrder & { delivery?: { quote: DeliveryQuote; fee: number } };

async function priceOrder(item: OrderItem, buyerEmail: string): Promise<Priced> {
  const priced = await priceGoods(item, buyerEmail);
  if (!priced.vendorId) return priced;
  const quote = await quoteDelivery({
    vendorId: priced.vendorId,
    branchId: priced.branchId,
    destination: { lat: item.deliveryLat, lng: item.deliveryLng, address: item.deliveryAddress }
  });
  const fee = feeFor(quote, item.fareMode === 'OPEN' ? undefined : item.deliveryOffer);
  return { ...withDeliveryFee(priced, fee), delivery: { quote, fee } };
}

/** Whether this order is negotiated (vendor orders while bidding is switched on). */
async function biddingOn(priced: Priced) {
  return !!priced.delivery && (await getOrCreateSettings()).deliveryBiddingEnabled;
}

/** The delivery columns frozen on a new order. */
function deliveryColumns(priced: Priced, item: OrderItem, opts: { bidding: boolean; guest: boolean }) {
  const d = priced.delivery;
  if (!d) return {};
  return {
    ...fareColumns({ bidding: opts.bidding, fee: d.fee, guest: opts.guest, fareMode: item.fareMode, autoAccept: item.autoAcceptRider }),
    deliveryLat: d.quote.destination?.lat ?? null,
    deliveryLng: d.quote.destination?.lng ?? null,
    deliveryDistanceKm: d.quote.distanceKm,
    deliveryMinFare: d.quote.minFare,
    deliveryPricing: pricingSnapshot(d.quote, d.fee)
  };
}

async function priceGoods(item: OrderItem, buyerEmail: string): Promise<PricedOrder> {
  if (item.items) return priceCart(item.items, isReviewerEmail(buyerEmail));
  const cylinderSize = item.cylinderSize!;
  const quantity = item.quantity!;
  if (item.listingId) {
    return priceListingOrder(
      item.listingId,
      cylinderSize,
      quantity,
      { kg: item.looseKg, amount: item.looseAmount },
      isReviewerEmail(buyerEmail),
      !!item.swap
    );
  }
  if (item.product) return pricePlatformOrder(item.product, cylinderSize, quantity);
  return { supplierName: item.supplierName!, unitPrice: 0, totalAmount: item.totalAmount! };
}

/** Prices the order, or answers the request with the pricing error. */
async function priceOrRespond(item: OrderItem, buyerEmail: string, res: Response): Promise<Priced | null> {
  try {
    return await priceOrder(item, buyerEmail);
  } catch (err) {
    if (err instanceof PricingError) {
      res.status(err.status).json({ error: err.message });
      return null;
    }
    throw err;
  }
}

/** The lines to store: a cart's, or the one line of a listing order. Platform products have none. */
function linesOf(priced: PricedOrder, cylinderSize: string, quantity: number): PricedLine[] {
  if (priced.lines?.length) return priced.lines;
  return priced.listingId ? [lineOf(priced, { cylinderSize, quantity })] : [];
}

type PaymentOutcome = { code: number; body: Record<string, unknown> };

/**
 * Checks the order's payment with the gateway it was started on and confirms
 * it. The amount collected must match the order, and a signed-in caller may
 * only confirm their own order.
 */
async function verifyOrderPayment(reference: string, consumerId?: string): Promise<PaymentOutcome> {
  const order = await prisma.order.findFirst({ where: { paystackRef: reference, ...(consumerId ? { consumerId } : {}) } });
  if (!order) return { code: 404, body: { error: 'Order not found or amount mismatch' } };

  // Always the gateway the order was started on, even if it is no longer enabled.
  const gateway = getGateway(order.paymentProvider);
  if (!gateway) return { code: 502, body: { error: 'Verification failed' } };

  try {
    const result = await gateway.verify(reference, order.totalAmount);
    if (result.state === 'amount_mismatch') {
      return { code: 404, body: { error: 'Order not found or amount mismatch' } };
    }
    if (result.state !== 'paid') {
      // Not an error until the payment is final: the customer may still be paying.
      return {
        code: 400,
        body: { error: 'Payment was not successful', paystackStatus: result.status ?? result.state }
      };
    }
  } catch (err) {
    return { code: 502, body: { error: err instanceof GatewayError ? err.message : 'Verification failed' } };
  }

  const confirmed = await confirmOrder(order.id);
  // The PIN goes back to whoever holds the payment reference (the payer): guests have no account to read it from.
  return {
    code: 200,
    body: { success: true, orderId: order.id, status: confirmed?.status, deliveryPin: confirmed?.deliveryPin ?? null }
  };
}

/**
 * Opens a payment for a freshly created order on the chosen gateway and stores
 * the reference and gateway id on the order. Throws with a message fit to show.
 */
async function startOrderPayment(
  gateway: PaymentGateway,
  order: { id: string; totalAmount: number; deliveryFee: number; vendorId: string | null; discountAmount?: number },
  customer: { email: string; name: string; phone?: string | null },
  meta: { supplierName: string; cylinderSize: string; guestCheckout?: boolean }
): Promise<StartedPayment> {
  const input = {
    reference: `4FG-${order.id}`,
    amountNaira: order.totalAmount,
    customer,
    callbackUrl: CALLBACK_URL,
    meta: { orderId: order.id, ...meta }
  };

  // Pay the vendor at checkout when the gateway can and the vendor has a payout account.
  let plan = await planVendorSplit(gateway, order);
  let started: StartedPayment;
  try {
    started = await gateway.initialize({ ...input, split: plan?.split });
  } catch (err) {
    // A split the gateway refused must not cost us the sale: pay the vendor later instead.
    // (If the gateway never answered, the payment may exist, so that is not retried.)
    if (!plan || !(err instanceof GatewayError) || err.indeterminate) throw err;
    console.error('[orders] split payment refused, retrying without it', { orderId: order.id, gateway: gateway.id, err });
    plan = null;
    started = await gateway.initialize(input);
  }

  // Persist the reference so we can verify later, and whether the vendor is settled by the gateway.
  await prisma.order.update({
    where: { id: order.id },
    data: {
      paystackRef: started.reference,
      paymentProvider: gateway.id,
      vendorSettledByGateway: !!plan,
      vendorSplitAmount: plan?.vendorAmount ?? null
    }
  });
  return started;
}

const initSchema = z.object(orderItemShape).superRefine(checkOrderItem);

router.post(
  '/initialize',
  requireAuth,
  asyncHandler(async (req, res) => {
    const result = initSchema.safeParse(req.body);
    if (!result.success) {
      return res.status(400).json({ error: result.error.issues[0].message });
    }

    const { deliveryAddress } = result.data;

    const gateway = resolveGateway(result.data.paymentProvider);
    if (!gateway) return res.status(400).json({ error: 'That payment method is not available' });

    const priced = await priceOrRespond(result.data, req.user!.email, res);
    if (!priced) return;
    const { supplierName, listingId, vendorId, branchId } = priced;
    // The server decides the stored size and quantity for loose-gas and cart orders.
    const cylinderSize = priced.cylinderSize ?? result.data.cylinderSize ?? '';
    const quantity = priced.quantity ?? result.data.quantity ?? 1;
    const lines = linesOf(priced, cylinderSize, quantity);

    const user = await prisma.user.findUnique({ where: { id: req.user!.sub } });
    if (!user) {
      return res.status(404).json({ error: 'User not found' });
    }

    // Promo code and free delivery (server-priced orders only).
    const wantsFree = !!result.data.useFreeDelivery && (priced.deliveryFee ?? 0) > 0 && user.freeDeliveryCredits > 0;
    let discounted: Discounted | null = null;
    if (result.data.promoCode || wantsFree) {
      if (!listingId && !result.data.product) return res.status(400).json({ error: 'Please update the app to use offers' });
      try {
        discounted = await applyDiscounts(priced, { userId: user.id, promoCode: result.data.promoCode || undefined, freeDelivery: wantsFree });
      } catch (err) {
        if (err instanceof PromoError) return res.status(400).json({ error: err.message, code: 'PROMO_INVALID' });
        throw err;
      }
    }
    // Take the credit now (compare-and-set); it is given back if the order is never paid.
    const freeDeliveryUsed = !!discounted?.freeDelivery && (await useFreeDeliveryCredit(user.id));
    if (discounted?.freeDelivery && !freeDeliveryUsed) {
      discounted = await applyDiscounts(priced, { userId: user.id, promoCode: result.data.promoCode || undefined, freeDelivery: false });
    }
    const totalAmount = discounted?.totalAmount ?? priced.totalAmount;
    const bidding = await biddingOn(priced);

    // Create order in PENDING state first so we have an ID for the reference
    let order;
    try {
      order = await prisma.$transaction(async (tx) => {
        const created = await tx.order.create({
          data: {
            consumerId: req.user!.sub,
            listingId,
            vendorId,
            branchId,
            supplierName,
            cylinderSize,
            quantity,
            totalAmount,
            deliveryFee: priced.deliveryFee ?? 0,
            discountAmount: discounted?.discountAmount ?? 0,
            freeDeliveryUsed,
            hasSwap: lines.some((l) => l.swap),
            deliveryAddress,
            ...deliveryColumns(priced, result.data, { bidding, guest: false }),
            deliveryPin: newDeliveryPin(),
            status: 'PENDING',
            ...(lines.length ? { items: { create: lines } } : {})
          }
        });
        if (discounted?.promoId && discounted.promoDiscount > 0) {
          await tx.promoRedemption.create({
            data: { promoId: discounted.promoId, userId: user.id, orderId: created.id, discount: discounted.promoDiscount }
          });
        }
        return created;
      });
    } catch (err) {
      if (freeDeliveryUsed) await refundFreeDeliveryCredit(user.id).catch(() => {});
      throw err;
    }

    try {
      const started = await startOrderPayment(
        gateway,
        order,
        { email: user.email, name: user.name, phone: user.phone },
        { supplierName, cylinderSize }
      );
      return res.json({
        orderId: order.id,
        reference: started.reference,
        authorizationUrl: started.authorizationUrl,
        amount: totalAmount,
        email: user.email
      });
    } catch (err: any) {
      // Clean up the pending order if the gateway could not open a payment (the promo use goes with it).
      await prisma.order.delete({ where: { id: order.id } }).catch(() => {});
      if (freeDeliveryUsed) await refundFreeDeliveryCredit(user.id).catch(() => {});
      return res.status(502).json({ error: err?.message ?? 'Payment initialization failed' });
    }
  })
);

/**
 * What checkout will charge, before paying: the price, a promo code's discount and
 * a free delivery, worked out exactly as /initialize will. Shows the code's error
 * (expired, used up…) so the app can say why before the customer pays.
 */
const quoteSchema = z
  .object({ ...orderItemShape, deliveryAddress: z.string().optional() })
  .superRefine((v, ctx) => checkOrderItem({ ...v, deliveryAddress: v.deliveryAddress ?? '' }, ctx));

router.post(
  '/quote',
  requireAuth,
  asyncHandler(async (req, res) => {
    const result = quoteSchema.safeParse(req.body);
    if (!result.success) return res.status(400).json({ error: result.error.issues[0].message });
    const priced = await priceOrRespond({ ...result.data, deliveryAddress: result.data.deliveryAddress ?? '' }, req.user!.email, res);
    if (!priced) return;
    const user = await prisma.user.findUnique({ where: { id: req.user!.sub }, select: { id: true, freeDeliveryCredits: true } });
    if (!user) return res.status(404).json({ error: 'User not found' });
    const wantsFree = !!result.data.useFreeDelivery && user.freeDeliveryCredits > 0;
    let promoError: string | null = null;
    let d: Discounted | null = null;
    try {
      d = await applyDiscounts(priced, { userId: user.id, promoCode: result.data.promoCode || undefined, freeDelivery: wantsFree });
    } catch (err) {
      if (!(err instanceof PromoError)) throw err;
      promoError = err.message;
      d = await applyDiscounts(priced, { userId: user.id, freeDelivery: wantsFree });
    }
    return res.json({
      subtotal: d.subtotal,
      deliveryFee: d.deliveryFee,
      promoDiscount: d.promoDiscount,
      freeDelivery: d.freeDelivery,
      discountAmount: d.discountAmount,
      totalAmount: d.totalAmount,
      freeDeliveryCredits: user.freeDeliveryCredits,
      promoError,
      // Vendor orders: the fare range for this trip (null for platform products).
      delivery: priced.delivery
        ? { ...publicQuote(priced.delivery.quote), fee: priced.delivery.fee, bidding: await biddingOn(priced) }
        : null
    });
  })
);

router.post(
  '/verify',
  requireAuth,
  asyncHandler(async (req, res) => {
    const { reference } = (req.body ?? {}) as { reference?: string };
    if (!reference) {
      return res.status(400).json({ error: 'reference is required' });
    }
    const outcome = await verifyOrderPayment(reference, req.user!.sub);
    return res.status(outcome.code).json(outcome.body);
  })
);

const guestInitSchema = z
  .object({
    email: z.string().email(),
    name: z.string().min(2).max(120).optional(),
    ...orderItemShape
  })
  .superRefine(checkOrderItem);

router.post(
  '/guest/initialize',
  asyncHandler(async (req, res) => {
    const result = guestInitSchema.safeParse(req.body);
    if (!result.success) {
      return res.status(400).json({ error: result.error.issues[0].message });
    }

    const { email, name, deliveryAddress } = result.data;

    const gateway = resolveGateway(result.data.paymentProvider);
    if (!gateway) return res.status(400).json({ error: 'That payment method is not available' });

    if (result.data.promoCode || result.data.useFreeDelivery) {
      return res.status(400).json({ error: 'Sign in to use a promo code or a free delivery', code: 'SIGN_IN_FOR_OFFERS' });
    }
    const priced = await priceOrRespond(result.data, email, res);
    if (!priced) return;
    const { supplierName, totalAmount, listingId, vendorId, branchId } = priced;
    const cylinderSize = priced.cylinderSize ?? result.data.cylinderSize ?? '';
    const quantity = priced.quantity ?? result.data.quantity ?? 1;
    const lines = linesOf(priced, cylinderSize, quantity);

    // Attach the order to an existing account with this email, or create a
    // lightweight guest account (unverified, random password) to own the order.
    let user = await prisma.user.findUnique({ where: { email } });
    if (!user) {
      user = await prisma.user.create({
        data: {
          email,
          name: name?.trim() || 'Guest customer',
          password: await bcrypt.hash(randomUUID(), 10),
          passwordSet: false,
          role: 'CONSUMER',
          emailVerified: false,
          signupChannel: 'guest_checkout'
        }
      });
    }

    const order = await prisma.order.create({
      data: {
        consumerId: user.id,
        listingId,
        vendorId,
        branchId,
        supplierName,
        cylinderSize,
        quantity,
        totalAmount,
        deliveryFee: priced.deliveryFee ?? 0,
        hasSwap: lines.some((l) => l.swap),
        deliveryAddress,
        ...deliveryColumns(priced, result.data, { bidding: await biddingOn(priced), guest: true }),
        deliveryPin: newDeliveryPin(),
        status: 'PENDING',
        ...(lines.length ? { items: { create: lines } } : {})
      }
    });

    try {
      const started = await startOrderPayment(
        gateway,
        order,
        { email, name: user.name, phone: user.phone },
        { supplierName, cylinderSize, guestCheckout: true }
      );
      return res.json({
        orderId: order.id,
        reference: started.reference,
        authorizationUrl: started.authorizationUrl,
        amount: totalAmount,
        email
      });
    } catch (err: any) {
      await prisma.order.delete({ where: { id: order.id } }).catch(() => {});
      return res.status(502).json({ error: err?.message ?? 'Payment initialization failed' });
    }
  })
);

// Unauthenticated verification for guest checkout. Safe because the order is
// only ever moved to the status the gateway itself reports, keyed by a reference
// that is generated server-side and returned to the payer.
router.post(
  '/guest/verify',
  asyncHandler(async (req, res) => {
    const { reference } = (req.body ?? {}) as { reference?: string };
    if (!reference) {
      return res.status(400).json({ error: 'reference is required' });
    }
    const outcome = await verifyOrderPayment(reference);
    return res.status(outcome.code).json(outcome.body);
  })
);

export default router;
