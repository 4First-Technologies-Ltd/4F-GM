-- The vendor's (or branch manager's) "pause orders" switch. Opening hours already
-- live in branches."openingHours" and are now enforced (lib/openingHours.ts).
ALTER TABLE "branches" ADD COLUMN "acceptingOrders" BOOLEAN NOT NULL DEFAULT true;
