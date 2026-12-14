-- Owner's activity log (vendor staff roles, step 5): user activity rows record the business
-- the action was done for, so the owner sees who on the team did what (Team → Activity).

-- AlterTable
ALTER TABLE "user_activity_logs" ADD COLUMN "vendorId" TEXT;

-- CreateIndex
CREATE INDEX "user_activity_logs_vendorId_createdAt_idx" ON "user_activity_logs"("vendorId", "createdAt");
