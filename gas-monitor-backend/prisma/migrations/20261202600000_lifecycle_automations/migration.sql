-- Lifecycle automations (ported from GoBuyMe) and last-active tracking.
ALTER TYPE "AuditAction" ADD VALUE 'AUTOMATION_CHANGED';

ALTER TABLE "users" ADD COLUMN "lastActiveAt" TIMESTAMP(3);
CREATE INDEX "users_lastActiveAt_idx" ON "users"("lastActiveAt");

CREATE TYPE "AutomationTrigger" AS ENUM ('WIN_BACK', 'FIRST_ORDER_NUDGE', 'INACTIVE_USER', 'VENDOR_INACTIVE');

CREATE TABLE "crm_automations" (
    "id" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "trigger" "AutomationTrigger" NOT NULL,
    "days" INTEGER NOT NULL,
    "cooldownDays" INTEGER NOT NULL DEFAULT 30,
    "subject" TEXT NOT NULL,
    "body" TEXT NOT NULL,
    "enabled" BOOLEAN NOT NULL DEFAULT false,
    "lastRunAt" TIMESTAMP(3),
    "createdByName" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,
    CONSTRAINT "crm_automations_pkey" PRIMARY KEY ("id")
);

ALTER TABLE "campaigns" ADD COLUMN "automationId" TEXT;
CREATE INDEX "campaigns_automationId_idx" ON "campaigns"("automationId");
ALTER TABLE "campaigns" ADD CONSTRAINT "campaigns_automationId_fkey" FOREIGN KEY ("automationId") REFERENCES "crm_automations"("id") ON DELETE SET NULL ON UPDATE CASCADE;
