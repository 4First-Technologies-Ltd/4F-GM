-- Back-in-stock / price-drop alerts and product ratings (accessories).

-- CreateEnum
CREATE TYPE "ListingAlertKind" AS ENUM ('BACK_IN_STOCK', 'PRICE_DROP');

-- CreateTable
CREATE TABLE "listing_alerts" (
    "id" TEXT NOT NULL,
    "userId" TEXT NOT NULL,
    "listingId" TEXT NOT NULL,
    "kind" "ListingAlertKind" NOT NULL,
    "priceAtSubscribe" DOUBLE PRECISION NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "notifiedAt" TIMESTAMP(3),

    CONSTRAINT "listing_alerts_pkey" PRIMARY KEY ("id")
);

CREATE TABLE "product_reviews" (
    "id" TEXT NOT NULL,
    "orderId" TEXT NOT NULL,
    "listingId" TEXT NOT NULL,
    "consumerId" TEXT NOT NULL,
    "rating" INTEGER NOT NULL,
    "comment" TEXT,
    "hiddenAt" TIMESTAMP(3),
    "hiddenReason" TEXT,
    "hiddenByName" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "product_reviews_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "listing_alerts_userId_listingId_kind_key" ON "listing_alerts"("userId", "listingId", "kind");
CREATE INDEX "listing_alerts_notifiedAt_kind_idx" ON "listing_alerts"("notifiedAt", "kind");
CREATE UNIQUE INDEX "product_reviews_orderId_listingId_key" ON "product_reviews"("orderId", "listingId");
CREATE INDEX "product_reviews_listingId_hiddenAt_idx" ON "product_reviews"("listingId", "hiddenAt");

-- AddForeignKey
ALTER TABLE "listing_alerts" ADD CONSTRAINT "listing_alerts_userId_fkey" FOREIGN KEY ("userId") REFERENCES "users"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "listing_alerts" ADD CONSTRAINT "listing_alerts_listingId_fkey" FOREIGN KEY ("listingId") REFERENCES "gas_listings"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "product_reviews" ADD CONSTRAINT "product_reviews_orderId_fkey" FOREIGN KEY ("orderId") REFERENCES "orders"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "product_reviews" ADD CONSTRAINT "product_reviews_listingId_fkey" FOREIGN KEY ("listingId") REFERENCES "gas_listings"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "product_reviews" ADD CONSTRAINT "product_reviews_consumerId_fkey" FOREIGN KEY ("consumerId") REFERENCES "users"("id") ON DELETE CASCADE ON UPDATE CASCADE;
