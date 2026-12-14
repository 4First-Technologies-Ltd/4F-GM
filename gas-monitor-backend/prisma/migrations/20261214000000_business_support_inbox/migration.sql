-- Business support inbox: a business (owner or staff with "Contact 4FG support") opens and
-- follows tickets with the 4FG team from its dashboard (routes/vendorSupport.ts).

-- AlterEnum
ALTER TYPE "TicketChannel" ADD VALUE 'BUSINESS';

-- AlterTable
ALTER TABLE "tickets" ADD COLUMN "vendorId" TEXT,
ADD COLUMN "openedByRole" TEXT;

-- CreateIndex
CREATE INDEX "tickets_vendorId_lastMessageAt_idx" ON "tickets"("vendorId", "lastMessageAt");

-- AddForeignKey
ALTER TABLE "tickets" ADD CONSTRAINT "tickets_vendorId_fkey" FOREIGN KEY ("vendorId") REFERENCES "vendor_profiles"("id") ON DELETE SET NULL ON UPDATE CASCADE;
