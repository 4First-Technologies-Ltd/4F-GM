-- Open bidding, phase 2: rider offers, counteroffers, top-ups (lib/deliveryNegotiation.ts).

CREATE TYPE "DeliveryFareMode" AS ENUM ('FIXED', 'OFFER', 'OPEN');
CREATE TYPE "DeliveryFareStatus" AS ENUM ('NEGOTIATING', 'AWAITING_TOPUP', 'LOCKED', 'EXPIRED');
CREATE TYPE "DeliveryOfferKind" AS ENUM ('ACCEPT_CUSTOMER_FARE', 'RIDER_COUNTER', 'CUSTOMER_COUNTER');
CREATE TYPE "DeliveryOfferStatus" AS ENUM ('OPEN', 'ACCEPTED', 'DECLINED', 'EXPIRED', 'WITHDRAWN', 'SUPERSEDED');
CREATE TYPE "DeliveryTopUpStatus" AS ENUM ('PENDING', 'PAID', 'FAILED');

ALTER TABLE "orders"
  ADD COLUMN "fareMode" "DeliveryFareMode" NOT NULL DEFAULT 'FIXED',
  ADD COLUMN "fareStatus" "DeliveryFareStatus",
  ADD COLUMN "customerFare" DOUBLE PRECISION,
  ADD COLUMN "paidFare" DOUBLE PRECISION,
  ADD COLUMN "agreedFare" DOUBLE PRECISION,
  ADD COLUMN "autoAcceptFare" BOOLEAN NOT NULL DEFAULT true,
  ADD COLUMN "negotiationExpiresAt" TIMESTAMP(3),
  ADD COLUMN "topUpDueAt" TIMESTAMP(3),
  ADD COLUMN "fareLockedAt" TIMESTAMP(3);

CREATE INDEX "orders_fareStatus_idx" ON "orders"("fareStatus") WHERE "fareStatus" IS NOT NULL;

ALTER TABLE "platform_settings"
  ADD COLUMN "deliveryBiddingEnabled" BOOLEAN NOT NULL DEFAULT false,
  ADD COLUMN "deliveryOfferTtlSec" INTEGER NOT NULL DEFAULT 120,
  ADD COLUMN "deliveryNegotiationWindowMin" INTEGER NOT NULL DEFAULT 10,
  ADD COLUMN "deliveryMaxCounterRounds" INTEGER NOT NULL DEFAULT 3,
  ADD COLUMN "deliveryTopUpWindowSec" INTEGER NOT NULL DEFAULT 300;

CREATE TABLE "delivery_offers" (
  "id" TEXT NOT NULL,
  "orderId" TEXT NOT NULL,
  "riderId" TEXT NOT NULL,
  "kind" "DeliveryOfferKind" NOT NULL,
  "status" "DeliveryOfferStatus" NOT NULL DEFAULT 'OPEN',
  "amount" DOUBLE PRECISION NOT NULL,
  "round" INTEGER NOT NULL DEFAULT 1,
  "expiresAt" TIMESTAMP(3) NOT NULL,
  "respondedAt" TIMESTAMP(3),
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "delivery_offers_pkey" PRIMARY KEY ("id")
);
CREATE INDEX "delivery_offers_orderId_status_idx" ON "delivery_offers"("orderId", "status");
CREATE INDEX "delivery_offers_riderId_status_idx" ON "delivery_offers"("riderId", "status");
-- One open offer per order and rider (Prisma cannot express a partial unique index).
CREATE UNIQUE INDEX "delivery_offers_one_open" ON "delivery_offers"("orderId", "riderId") WHERE "status" = 'OPEN';
ALTER TABLE "delivery_offers" ADD CONSTRAINT "delivery_offers_orderId_fkey" FOREIGN KEY ("orderId") REFERENCES "orders"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "delivery_offers" ADD CONSTRAINT "delivery_offers_riderId_fkey" FOREIGN KEY ("riderId") REFERENCES "rider_profiles"("id") ON DELETE CASCADE ON UPDATE CASCADE;

CREATE TABLE "delivery_negotiation_events" (
  "id" TEXT NOT NULL,
  "orderId" TEXT NOT NULL,
  "actor" TEXT NOT NULL,
  "riderId" TEXT,
  "type" TEXT NOT NULL,
  "amount" DOUBLE PRECISION,
  "note" TEXT,
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "delivery_negotiation_events_pkey" PRIMARY KEY ("id")
);
CREATE INDEX "delivery_negotiation_events_orderId_createdAt_idx" ON "delivery_negotiation_events"("orderId", "createdAt");
ALTER TABLE "delivery_negotiation_events" ADD CONSTRAINT "delivery_negotiation_events_orderId_fkey" FOREIGN KEY ("orderId") REFERENCES "orders"("id") ON DELETE CASCADE ON UPDATE CASCADE;

CREATE TABLE "delivery_top_ups" (
  "id" TEXT NOT NULL,
  "orderId" TEXT NOT NULL,
  "offerId" TEXT,
  "amount" DOUBLE PRECISION NOT NULL,
  "status" "DeliveryTopUpStatus" NOT NULL DEFAULT 'PENDING',
  "paymentProvider" TEXT NOT NULL,
  "reference" TEXT NOT NULL,
  "gatewayStatus" TEXT,
  "paidAt" TIMESTAMP(3),
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "delivery_top_ups_pkey" PRIMARY KEY ("id")
);
CREATE UNIQUE INDEX "delivery_top_ups_reference_key" ON "delivery_top_ups"("reference");
CREATE INDEX "delivery_top_ups_orderId_idx" ON "delivery_top_ups"("orderId");
CREATE INDEX "delivery_top_ups_status_createdAt_idx" ON "delivery_top_ups"("status", "createdAt");
ALTER TABLE "delivery_top_ups" ADD CONSTRAINT "delivery_top_ups_orderId_fkey" FOREIGN KEY ("orderId") REFERENCES "orders"("id") ON DELETE CASCADE ON UPDATE CASCADE;
