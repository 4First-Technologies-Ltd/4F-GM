-- Several branches at once: products are copied per branch (copyGroupId links the copies,
-- each keeps its own stock and price); a service lists the branches it is offered from
-- (none = the whole business), and each booking records the branch that serves it.

-- AlterTable
ALTER TABLE "gas_listings" ADD COLUMN "copyGroupId" TEXT;
ALTER TABLE "service_requests" ADD COLUMN "branchId" TEXT;

-- CreateTable
CREATE TABLE "service_listing_branches" (
    "serviceId" TEXT NOT NULL,
    "branchId" TEXT NOT NULL,

    CONSTRAINT "service_listing_branches_pkey" PRIMARY KEY ("serviceId","branchId")
);

-- CreateIndex
CREATE INDEX "gas_listings_copyGroupId_idx" ON "gas_listings"("copyGroupId");
CREATE INDEX "service_requests_branchId_idx" ON "service_requests"("branchId");
CREATE INDEX "service_listing_branches_branchId_idx" ON "service_listing_branches"("branchId");

-- AddForeignKey
ALTER TABLE "service_listing_branches" ADD CONSTRAINT "service_listing_branches_serviceId_fkey" FOREIGN KEY ("serviceId") REFERENCES "service_listings"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "service_listing_branches" ADD CONSTRAINT "service_listing_branches_branchId_fkey" FOREIGN KEY ("branchId") REFERENCES "branches"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "service_requests" ADD CONSTRAINT "service_requests_branchId_fkey" FOREIGN KEY ("branchId") REFERENCES "branches"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- A service with a branch keeps it as its one branch; bookings of it were served from there.
INSERT INTO "service_listing_branches" ("serviceId", "branchId")
SELECT "id", "branchId" FROM "service_listings" WHERE "branchId" IS NOT NULL;

UPDATE "service_requests" r SET "branchId" = s."branchId"
FROM "service_listings" s WHERE r."serviceId" = s."id" AND s."branchId" IS NOT NULL;
