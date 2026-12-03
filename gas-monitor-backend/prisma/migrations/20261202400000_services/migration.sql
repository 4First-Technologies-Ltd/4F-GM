-- Services: listings with a call-out fee, bookings, and earnings that can belong to a booking.

-- CreateEnum
CREATE TYPE "ServiceCategory" AS ENUM ('INSTALLATION', 'LEAK_CHECK', 'CYLINDER_REPAIR', 'REGULATOR_REPAIR', 'COOKER_REPAIR', 'MAINTENANCE', 'OTHER');
CREATE TYPE "ServiceRequestStatus" AS ENUM ('PENDING_PAYMENT', 'REQUESTED', 'ACCEPTED', 'IN_PROGRESS', 'COMPLETED', 'DECLINED', 'CANCELLED', 'EXPIRED');

-- An earning pays for an order or for a service request.
ALTER TABLE "earnings" ALTER COLUMN "orderId" DROP NOT NULL;
ALTER TABLE "earnings" ADD COLUMN "serviceRequestId" TEXT;

-- CreateTable
CREATE TABLE "service_listings" (
    "id" TEXT NOT NULL,
    "vendorId" TEXT NOT NULL,
    "branchId" TEXT,
    "category" "ServiceCategory" NOT NULL,
    "title" TEXT NOT NULL,
    "description" TEXT,
    "calloutFee" INTEGER NOT NULL,
    "pricingNote" TEXT,
    "areas" TEXT[] DEFAULT ARRAY[]::TEXT[],
    "radiusKm" DOUBLE PRECISION,
    "imageKey" TEXT,
    "isActive" BOOLEAN NOT NULL DEFAULT true,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "service_listings_pkey" PRIMARY KEY ("id")
);

CREATE TABLE "service_requests" (
    "id" TEXT NOT NULL,
    "serviceId" TEXT NOT NULL,
    "vendorId" TEXT NOT NULL,
    "customerId" TEXT NOT NULL,
    "address" TEXT NOT NULL,
    "preferredTime" TEXT NOT NULL,
    "notes" TEXT,
    "calloutFee" INTEGER NOT NULL,
    "commissionPercent" DOUBLE PRECISION NOT NULL,
    "status" "ServiceRequestStatus" NOT NULL DEFAULT 'PENDING_PAYMENT',
    "paymentProvider" TEXT NOT NULL DEFAULT 'PAYSTACK',
    "paymentRef" TEXT,
    "paymentStatus" TEXT,
    "completionPin" TEXT NOT NULL,
    "pinAttempts" INTEGER NOT NULL DEFAULT 0,
    "pinLockedUntil" TIMESTAMP(3),
    "paidAt" TIMESTAMP(3),
    "acceptedAt" TIMESTAMP(3),
    "startedAt" TIMESTAMP(3),
    "completedAt" TIMESTAMP(3),
    "closedAt" TIMESTAMP(3),
    "closeReason" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "service_requests_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "earnings_serviceRequestId_key" ON "earnings"("serviceRequestId");
CREATE INDEX "service_listings_vendorId_idx" ON "service_listings"("vendorId");
CREATE INDEX "service_listings_category_isActive_idx" ON "service_listings"("category", "isActive");
CREATE UNIQUE INDEX "service_requests_paymentRef_key" ON "service_requests"("paymentRef");
CREATE INDEX "service_requests_vendorId_status_idx" ON "service_requests"("vendorId", "status");
CREATE INDEX "service_requests_customerId_createdAt_idx" ON "service_requests"("customerId", "createdAt");
CREATE INDEX "service_requests_status_createdAt_idx" ON "service_requests"("status", "createdAt");

-- AddForeignKey
ALTER TABLE "earnings" ADD CONSTRAINT "earnings_serviceRequestId_fkey" FOREIGN KEY ("serviceRequestId") REFERENCES "service_requests"("id") ON DELETE SET NULL ON UPDATE CASCADE;
ALTER TABLE "service_listings" ADD CONSTRAINT "service_listings_vendorId_fkey" FOREIGN KEY ("vendorId") REFERENCES "vendor_profiles"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "service_listings" ADD CONSTRAINT "service_listings_branchId_fkey" FOREIGN KEY ("branchId") REFERENCES "branches"("id") ON DELETE SET NULL ON UPDATE CASCADE;
ALTER TABLE "service_requests" ADD CONSTRAINT "service_requests_serviceId_fkey" FOREIGN KEY ("serviceId") REFERENCES "service_listings"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "service_requests" ADD CONSTRAINT "service_requests_vendorId_fkey" FOREIGN KEY ("vendorId") REFERENCES "vendor_profiles"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "service_requests" ADD CONSTRAINT "service_requests_customerId_fkey" FOREIGN KEY ("customerId") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
