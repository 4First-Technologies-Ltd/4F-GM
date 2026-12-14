-- Delivery pricing by distance (lib/deliveryPricing.ts). Phase 1 of open-bidding delivery fares.

-- Where a saved address is.
ALTER TABLE "addresses" ADD COLUMN "lat" DOUBLE PRECISION;
ALTER TABLE "addresses" ADD COLUMN "lng" DOUBLE PRECISION;

-- The destination and the fare rules applied, frozen on the order at checkout.
ALTER TABLE "orders" ADD COLUMN "deliveryLat" DOUBLE PRECISION;
ALTER TABLE "orders" ADD COLUMN "deliveryLng" DOUBLE PRECISION;
ALTER TABLE "orders" ADD COLUMN "deliveryDistanceKm" DOUBLE PRECISION;
ALTER TABLE "orders" ADD COLUMN "deliveryMinFare" DOUBLE PRECISION;
ALTER TABLE "orders" ADD COLUMN "deliveryPricing" JSONB;

-- The default fare rule (placeholders, edited in admin Settings → Delivery pricing).
ALTER TABLE "platform_settings" ADD COLUMN "deliveryBaseFare" INTEGER NOT NULL DEFAULT 1000;
ALTER TABLE "platform_settings" ADD COLUMN "deliveryPerKmFare" INTEGER NOT NULL DEFAULT 150;
ALTER TABLE "platform_settings" ADD COLUMN "deliveryMinFare" INTEGER NOT NULL DEFAULT 2000;
ALTER TABLE "platform_settings" ADD COLUMN "deliveryFallbackFare" INTEGER NOT NULL DEFAULT 2000;
ALTER TABLE "platform_settings" ADD COLUMN "deliveryRoadFactor" DOUBLE PRECISION NOT NULL DEFAULT 1.3;
ALTER TABLE "platform_settings" ADD COLUMN "deliveryRecommendedUpliftPercent" INTEGER NOT NULL DEFAULT 25;
ALTER TABLE "platform_settings" ADD COLUMN "deliveryMaxFareMultiplier" DOUBLE PRECISION NOT NULL DEFAULT 3;
ALTER TABLE "platform_settings" ADD COLUMN "deliveryRoundTo" INTEGER NOT NULL DEFAULT 50;
ALTER TABLE "platform_settings" ADD COLUMN "deliveryMaxDistanceKm" DOUBLE PRECISION NOT NULL DEFAULT 60;

-- Per-state / per-city overrides.
CREATE TABLE "delivery_zones" (
    "id" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "state" TEXT NOT NULL,
    "city" TEXT,
    "baseFare" INTEGER,
    "perKmFare" INTEGER,
    "minFare" INTEGER,
    "isActive" BOOLEAN NOT NULL DEFAULT true,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "delivery_zones_pkey" PRIMARY KEY ("id")
);

CREATE INDEX "delivery_zones_state_city_idx" ON "delivery_zones"("state", "city");
