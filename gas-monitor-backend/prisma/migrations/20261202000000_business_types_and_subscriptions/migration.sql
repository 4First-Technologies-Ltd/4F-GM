-- Business types (gas / accessories / services), billing model, subscription billing.
-- Existing vendors are gas vendors on commission, which the defaults give them.

-- CreateEnum
CREATE TYPE "BusinessType" AS ENUM ('GAS', 'ACCESSORIES', 'SERVICES');
CREATE TYPE "BillingModel" AS ENUM ('COMMISSION', 'SUBSCRIPTION');
CREATE TYPE "SubscriptionInterval" AS ENUM ('MONTHLY', 'YEARLY');
CREATE TYPE "SubscriptionStatus" AS ENUM ('TRIALING', 'ACTIVE', 'PAST_DUE', 'CANCELLED', 'EXPIRED');
CREATE TYPE "SubscriptionInvoiceStatus" AS ENUM ('PENDING', 'PAID', 'FAILED', 'VOID');

-- AlterEnum
ALTER TYPE "AuditAction" ADD VALUE 'SUBSCRIPTION_PLAN_CHANGED';
ALTER TYPE "AuditAction" ADD VALUE 'SUBSCRIPTION_CHANGED';
ALTER TYPE "AuditAction" ADD VALUE 'VENDOR_BILLING_CHANGED';

-- AlterTable
ALTER TABLE "vendor_profiles"
  ADD COLUMN "businessTypes" "BusinessType"[] DEFAULT ARRAY['GAS']::"BusinessType"[],
  ADD COLUMN "billingModel" "BillingModel" NOT NULL DEFAULT 'COMMISSION';

ALTER TABLE "platform_settings"
  ADD COLUMN "subscriptionTrialDays" INTEGER NOT NULL DEFAULT 14,
  ADD COLUMN "subscriptionGraceDays" INTEGER NOT NULL DEFAULT 7,
  ADD COLUMN "serviceCalloutCommissionPercent" DOUBLE PRECISION NOT NULL DEFAULT 7;

-- CreateTable
CREATE TABLE "subscription_plans" (
    "id" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "description" TEXT NOT NULL DEFAULT '',
    "price" INTEGER NOT NULL,
    "interval" "SubscriptionInterval" NOT NULL DEFAULT 'MONTHLY',
    "maxListings" INTEGER,
    "maxBranches" INTEGER NOT NULL DEFAULT 1,
    "featured" BOOLEAN NOT NULL DEFAULT false,
    "isActive" BOOLEAN NOT NULL DEFAULT true,
    "sortOrder" INTEGER NOT NULL DEFAULT 0,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "subscription_plans_pkey" PRIMARY KEY ("id")
);

CREATE TABLE "vendor_subscriptions" (
    "id" TEXT NOT NULL,
    "vendorId" TEXT NOT NULL,
    "planId" TEXT NOT NULL,
    "pendingPlanId" TEXT,
    "status" "SubscriptionStatus" NOT NULL,
    "currentPeriodStart" TIMESTAMP(3) NOT NULL,
    "currentPeriodEnd" TIMESTAMP(3) NOT NULL,
    "accessUntil" TIMESTAMP(3) NOT NULL,
    "trialUsed" BOOLEAN NOT NULL DEFAULT false,
    "cancelAtPeriodEnd" BOOLEAN NOT NULL DEFAULT false,
    "cancelledAt" TIMESTAMP(3),
    "pastDueSince" TIMESTAMP(3),
    "authorizationCode" TEXT,
    "cardLast4" TEXT,
    "cardBrand" TEXT,
    "cardExpiry" TEXT,
    "renewalAttempts" INTEGER NOT NULL DEFAULT 0,
    "lastAttemptAt" TIMESTAMP(3),
    "remindedForPeriodEnd" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "vendor_subscriptions_pkey" PRIMARY KEY ("id")
);

CREATE TABLE "subscription_invoices" (
    "id" TEXT NOT NULL,
    "subscriptionId" TEXT,
    "vendorId" TEXT NOT NULL,
    "planId" TEXT NOT NULL,
    "amount" INTEGER NOT NULL,
    "reference" TEXT NOT NULL,
    "kind" TEXT NOT NULL,
    "status" "SubscriptionInvoiceStatus" NOT NULL DEFAULT 'PENDING',
    "periodStart" TIMESTAMP(3),
    "periodEnd" TIMESTAMP(3),
    "paidAt" TIMESTAMP(3),
    "failureReason" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "subscription_invoices_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "vendor_subscriptions_vendorId_key" ON "vendor_subscriptions"("vendorId");
CREATE INDEX "vendor_subscriptions_status_currentPeriodEnd_idx" ON "vendor_subscriptions"("status", "currentPeriodEnd");
CREATE INDEX "vendor_subscriptions_accessUntil_idx" ON "vendor_subscriptions"("accessUntil");
CREATE UNIQUE INDEX "subscription_invoices_reference_key" ON "subscription_invoices"("reference");
CREATE INDEX "subscription_invoices_vendorId_createdAt_idx" ON "subscription_invoices"("vendorId", "createdAt");
CREATE INDEX "subscription_invoices_status_createdAt_idx" ON "subscription_invoices"("status", "createdAt");

-- AddForeignKey
ALTER TABLE "vendor_subscriptions" ADD CONSTRAINT "vendor_subscriptions_vendorId_fkey" FOREIGN KEY ("vendorId") REFERENCES "vendor_profiles"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "vendor_subscriptions" ADD CONSTRAINT "vendor_subscriptions_planId_fkey" FOREIGN KEY ("planId") REFERENCES "subscription_plans"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "vendor_subscriptions" ADD CONSTRAINT "vendor_subscriptions_pendingPlanId_fkey" FOREIGN KEY ("pendingPlanId") REFERENCES "subscription_plans"("id") ON DELETE SET NULL ON UPDATE CASCADE;
ALTER TABLE "subscription_invoices" ADD CONSTRAINT "subscription_invoices_subscriptionId_fkey" FOREIGN KEY ("subscriptionId") REFERENCES "vendor_subscriptions"("id") ON DELETE SET NULL ON UPDATE CASCADE;
ALTER TABLE "subscription_invoices" ADD CONSTRAINT "subscription_invoices_vendorId_fkey" FOREIGN KEY ("vendorId") REFERENCES "vendor_profiles"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "subscription_invoices" ADD CONSTRAINT "subscription_invoices_planId_fkey" FOREIGN KEY ("planId") REFERENCES "subscription_plans"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- Seed placeholder plans (admins edit prices and limits in admin Subscriptions → Plans).
INSERT INTO "subscription_plans" ("id", "name", "description", "price", "interval", "maxListings", "maxBranches", "featured", "sortOrder", "updatedAt") VALUES
  ('8f1d2c3a-0001-4c1e-9a10-000000000001', 'Starter', 'For a single shop or a solo service provider.', 5000, 'MONTHLY', 20, 1, false, 1, CURRENT_TIMESTAMP),
  ('8f1d2c3a-0002-4c1e-9a10-000000000002', 'Business', 'More listings and branches, plus featured placement.', 15000, 'MONTHLY', 100, 5, true, 2, CURRENT_TIMESTAMP),
  ('8f1d2c3a-0003-4c1e-9a10-000000000003', 'Business (yearly)', 'Business, paid yearly: two months free.', 150000, 'YEARLY', 100, 5, true, 3, CURRENT_TIMESTAMP);
