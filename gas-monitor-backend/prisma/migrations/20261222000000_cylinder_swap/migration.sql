-- Cylinder swap: a vendor's own cylinder swapped like for like (customer returns an empty of the same size), no deposit.
CREATE TYPE "SwapOutcome" AS ENUM ('COLLECTED', 'NOT_RETURNED');

ALTER TABLE "gas_listings" ADD COLUMN "swapEnabled" BOOLEAN NOT NULL DEFAULT false;
ALTER TABLE "gas_listings" ADD COLUMN "swapDiscountPerKg" DOUBLE PRECISION NOT NULL DEFAULT 0;

ALTER TABLE "order_items" ADD COLUMN "swap" BOOLEAN NOT NULL DEFAULT false;

ALTER TABLE "orders" ADD COLUMN "hasSwap" BOOLEAN NOT NULL DEFAULT false;
ALTER TABLE "orders" ADD COLUMN "swapOutcome" "SwapOutcome";
ALTER TABLE "orders" ADD COLUMN "emptiesCollectedAt" TIMESTAMP(3);
