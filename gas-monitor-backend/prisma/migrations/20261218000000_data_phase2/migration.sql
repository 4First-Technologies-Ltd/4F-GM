-- Data Collation Framework, phase 2 (lib/dataEvents.ts, CLAUDE.md "Data collation framework").
-- CreateEnum
CREATE TYPE "CustomerCategory" AS ENUM ('HOUSEHOLD', 'INDIVIDUAL', 'RESTAURANT', 'HOTEL', 'STUDENT_HOSTEL', 'GAS_RETAILER', 'GAS_DISTRIBUTOR', 'COMMERCIAL_KITCHEN', 'HEALTHCARE', 'INDUSTRIAL', 'EDUCATION', 'GOVERNMENT', 'OTHER_BUSINESS');

-- CreateEnum
CREATE TYPE "CookingFuel" AS ENUM ('LPG', 'KEROSENE', 'FIREWOOD', 'CHARCOAL', 'ELECTRICITY', 'BIOGAS', 'OTHER', 'NONE');

-- CreateEnum
CREATE TYPE "PurchaseFrequency" AS ENUM ('WEEKLY', 'FORTNIGHTLY', 'MONTHLY', 'EVERY_TWO_MONTHS', 'LESS_OFTEN');

-- CreateEnum
CREATE TYPE "DeliveryPreference" AS ENUM ('DELIVERY', 'PICKUP', 'EITHER');

-- CreateEnum
CREATE TYPE "CylinderCondition" AS ENUM ('GOOD', 'FAIR', 'DAMAGED', 'UNSAFE', 'UNKNOWN');

-- CreateEnum
CREATE TYPE "CylinderStatus" AS ENUM ('ACTIVE', 'OUT_OF_SERVICE', 'RETIRED');

-- CreateEnum
CREATE TYPE "CylinderEventKind" AS ENUM ('REGISTERED', 'ASSIGNED', 'TRANSFERRED', 'REFILLED', 'INSPECTED', 'MAINTAINED', 'RECERTIFIED', 'DAMAGED', 'REPLACED', 'RETIRED');

-- CreateEnum
CREATE TYPE "InstallResult" AS ENUM ('COMMISSIONED', 'FAILED', 'PENDING');

-- CreateEnum
CREATE TYPE "CalibrationResult" AS ENUM ('PASS', 'FAIL');

-- CreateEnum
CREATE TYPE "RefillOutcome" AS ENUM ('MATCHED', 'SHORT', 'OVER', 'NO_READINGS', 'NOT_COMPARABLE');

-- CreateEnum
CREATE TYPE "DisputeStatus" AS ENUM ('NONE', 'OPEN', 'RESOLVED');

-- CreateEnum
CREATE TYPE "SafetyCategory" AS ENUM ('LEAK_SUSPECTED', 'FIRE', 'EXPLOSION', 'CYLINDER_DAMAGE', 'REGULATOR_FAULT', 'HOSE_FAULT', 'APPLIANCE_FAULT', 'INJURY', 'NEAR_MISS', 'OTHER');

-- CreateEnum
CREATE TYPE "SafetySeverity" AS ENUM ('LOW', 'MEDIUM', 'HIGH', 'CRITICAL');

-- CreateEnum
CREATE TYPE "SafetyStatus" AS ENUM ('REPORTED', 'UNDER_INVESTIGATION', 'INSPECTED', 'CONFIRMED', 'UNCONFIRMED', 'RESOLVED');

-- CreateEnum
CREATE TYPE "SafetySource" AS ENUM ('CUSTOMER', 'BUSINESS', 'DEVICE_ALERT', 'ADMIN');

-- AlterEnum
-- This migration adds more than one value to an enum.
-- With PostgreSQL versions 11 and earlier, this is not possible
-- in a single migration. This can be worked around by creating
-- multiple migrations, each migration adding only one value to
-- the enum.


ALTER TYPE "AuditAction" ADD VALUE 'CYLINDER_CHANGED';
ALTER TYPE "AuditAction" ADD VALUE 'DEVICE_RECORD_CHANGED';
ALTER TYPE "AuditAction" ADD VALUE 'SAFETY_INCIDENT_CHANGED';
ALTER TYPE "AuditAction" ADD VALUE 'REFILL_DISPUTE_CHANGED';

-- AlterEnum
-- This migration adds more than one value to an enum.
-- With PostgreSQL versions 11 and earlier, this is not possible
-- in a single migration. This can be worked around by creating
-- multiple migrations, each migration adding only one value to
-- the enum.


ALTER TYPE "TicketCategory" ADD VALUE 'MEASUREMENT';
ALTER TYPE "TicketCategory" ADD VALUE 'ACCESSORY';
ALTER TYPE "TicketCategory" ADD VALUE 'SERVICE';
ALTER TYPE "TicketCategory" ADD VALUE 'SAFETY';

-- AlterTable
ALTER TABLE "devices" ADD COLUMN     "batch" TEXT,
ADD COLUMN     "manufacturedAt" TIMESTAMP(3),
ADD COLUMN     "serialNumber" TEXT,
ADD COLUMN     "soldAt" TIMESTAMP(3),
ADD COLUMN     "warrantyUntil" TIMESTAMP(3);

-- AlterTable
ALTER TABLE "users" ADD COLUMN     "area" TEXT,
ADD COLUMN     "city" TEXT,
ADD COLUMN     "customerCategory" "CustomerCategory",
ADD COLUMN     "lga" TEXT,
ADD COLUMN     "signupCampaign" TEXT,
ADD COLUMN     "signupChannel" TEXT,
ADD COLUMN     "signupSource" TEXT,
ADD COLUMN     "state" TEXT;

-- CreateTable
CREATE TABLE "household_profiles" (
    "userId" TEXT NOT NULL,
    "householdSize" INTEGER,
    "cylinderCount" INTEGER,
    "cylinderSizesKg" DOUBLE PRECISION[],
    "applianceCount" INTEGER,
    "primaryFuel" "CookingFuel",
    "secondaryFuel" "CookingFuel",
    "purchaseFrequency" "PurchaseFrequency",
    "typicalRefillKg" DOUBLE PRECISION,
    "monthlySpendNaira" INTEGER,
    "preferredDelivery" "DeliveryPreference",
    "preferredVendorId" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "household_profiles_pkey" PRIMARY KEY ("userId")
);

-- CreateTable
CREATE TABLE "cylinders" (
    "id" TEXT NOT NULL,
    "serialNumber" TEXT,
    "manufacturer" TEXT,
    "brand" TEXT,
    "model" TEXT,
    "gasType" "GasType",
    "capacityKg" DOUBLE PRECISION NOT NULL,
    "tareWeightKg" DOUBLE PRECISION,
    "manufacturedAt" TIMESTAMP(3),
    "ownerId" TEXT,
    "profileId" TEXT,
    "custodianVendorId" TEXT,
    "condition" "CylinderCondition" NOT NULL DEFAULT 'UNKNOWN',
    "status" "CylinderStatus" NOT NULL DEFAULT 'ACTIVE',
    "lastInspectedAt" TIMESTAMP(3),
    "nextInspectionDue" TIMESTAMP(3),
    "retiredAt" TIMESTAMP(3),
    "notes" TEXT,
    "createdByName" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "cylinders_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "cylinder_events" (
    "id" TEXT NOT NULL,
    "cylinderId" TEXT NOT NULL,
    "kind" "CylinderEventKind" NOT NULL,
    "occurredAt" TIMESTAMP(3) NOT NULL,
    "notes" TEXT,
    "result" TEXT,
    "evidenceUrl" TEXT,
    "classification" "DataClass" NOT NULL DEFAULT 'REPORTED',
    "actorType" TEXT NOT NULL,
    "actorName" TEXT,
    "orderId" TEXT,
    "deviceId" TEXT,
    "dedupeKey" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "cylinder_events_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "device_installations" (
    "id" TEXT NOT NULL,
    "deviceId" TEXT NOT NULL,
    "customerId" TEXT,
    "cylinderId" TEXT,
    "installedAt" TIMESTAMP(3) NOT NULL,
    "location" TEXT,
    "state" TEXT,
    "city" TEXT,
    "installerName" TEXT NOT NULL,
    "checklist" JSONB,
    "calibrationRef" TEXT,
    "result" "InstallResult" NOT NULL,
    "notes" TEXT,
    "recordedByName" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "device_installations_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "device_calibrations" (
    "id" TEXT NOT NULL,
    "deviceId" TEXT NOT NULL,
    "calibratedAt" TIMESTAMP(3) NOT NULL,
    "technician" TEXT NOT NULL,
    "referenceKg" DOUBLE PRECISION NOT NULL,
    "measuredKg" DOUBLE PRECISION NOT NULL,
    "differenceKg" DOUBLE PRECISION NOT NULL,
    "toleranceKg" DOUBLE PRECISION NOT NULL,
    "conditions" TEXT,
    "result" "CalibrationResult" NOT NULL,
    "evidenceUrl" TEXT,
    "nextDueAt" TIMESTAMP(3),
    "recordedByName" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "device_calibrations_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "device_status_changes" (
    "id" BIGSERIAL NOT NULL,
    "deviceId" TEXT NOT NULL,
    "online" BOOLEAN NOT NULL,
    "at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "device_status_changes_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "listing_changes" (
    "id" BIGSERIAL NOT NULL,
    "listingId" TEXT NOT NULL,
    "vendorId" TEXT NOT NULL,
    "branchId" TEXT,
    "kind" TEXT NOT NULL,
    "oldValue" DOUBLE PRECISION,
    "newValue" DOUBLE PRECISION,
    "changedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "listing_changes_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "refill_verifications" (
    "orderId" TEXT NOT NULL,
    "deviceId" TEXT NOT NULL,
    "customerId" TEXT NOT NULL,
    "vendorId" TEXT,
    "declaredKg" DOUBLE PRECISION,
    "beforeKg" DOUBLE PRECISION,
    "afterKg" DOUBLE PRECISION,
    "measuredKg" DOUBLE PRECISION,
    "differenceKg" DOUBLE PRECISION,
    "outcome" "RefillOutcome" NOT NULL,
    "disputeStatus" "DisputeStatus" NOT NULL DEFAULT 'NONE',
    "disputeNote" TEXT,
    "resolution" TEXT,
    "resolvedByName" TEXT,
    "computedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "refill_verifications_pkey" PRIMARY KEY ("orderId")
);

-- CreateTable
CREATE TABLE "safety_incidents" (
    "id" TEXT NOT NULL,
    "number" SERIAL NOT NULL,
    "source" "SafetySource" NOT NULL,
    "reporterId" TEXT,
    "vendorId" TEXT,
    "deviceId" TEXT,
    "deviceAlertRef" TEXT,
    "orderId" TEXT,
    "cylinderId" TEXT,
    "category" "SafetyCategory" NOT NULL,
    "description" TEXT NOT NULL,
    "equipment" TEXT,
    "location" TEXT,
    "state" TEXT,
    "city" TEXT,
    "reportedSeverity" "SafetySeverity" NOT NULL,
    "status" "SafetyStatus" NOT NULL DEFAULT 'REPORTED',
    "assignedToName" TEXT,
    "inspectedBy" TEXT,
    "findings" TEXT,
    "correctiveAction" TEXT,
    "evidence" TEXT,
    "resolvedAt" TIMESTAMP(3),
    "followUpAt" TIMESTAMP(3),
    "followUpNotes" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "safety_incidents_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "cylinders_serialNumber_key" ON "cylinders"("serialNumber");

-- CreateIndex
CREATE UNIQUE INDEX "cylinders_profileId_key" ON "cylinders"("profileId");

-- CreateIndex
CREATE INDEX "cylinders_ownerId_idx" ON "cylinders"("ownerId");

-- CreateIndex
CREATE INDEX "cylinders_custodianVendorId_idx" ON "cylinders"("custodianVendorId");

-- CreateIndex
CREATE UNIQUE INDEX "cylinder_events_dedupeKey_key" ON "cylinder_events"("dedupeKey");

-- CreateIndex
CREATE INDEX "cylinder_events_cylinderId_occurredAt_idx" ON "cylinder_events"("cylinderId", "occurredAt");

-- CreateIndex
CREATE INDEX "device_installations_deviceId_installedAt_idx" ON "device_installations"("deviceId", "installedAt");

-- CreateIndex
CREATE INDEX "device_calibrations_deviceId_calibratedAt_idx" ON "device_calibrations"("deviceId", "calibratedAt");

-- CreateIndex
CREATE INDEX "device_status_changes_deviceId_at_idx" ON "device_status_changes"("deviceId", "at");

-- CreateIndex
CREATE INDEX "device_status_changes_at_idx" ON "device_status_changes"("at");

-- CreateIndex
CREATE INDEX "listing_changes_listingId_changedAt_idx" ON "listing_changes"("listingId", "changedAt");

-- CreateIndex
CREATE INDEX "listing_changes_kind_changedAt_idx" ON "listing_changes"("kind", "changedAt");

-- CreateIndex
CREATE INDEX "refill_verifications_outcome_computedAt_idx" ON "refill_verifications"("outcome", "computedAt");

-- CreateIndex
CREATE INDEX "refill_verifications_vendorId_idx" ON "refill_verifications"("vendorId");

-- CreateIndex
CREATE UNIQUE INDEX "safety_incidents_number_key" ON "safety_incidents"("number");

-- CreateIndex
CREATE INDEX "safety_incidents_status_createdAt_idx" ON "safety_incidents"("status", "createdAt");

-- CreateIndex
CREATE INDEX "safety_incidents_reporterId_idx" ON "safety_incidents"("reporterId");

-- CreateIndex
CREATE UNIQUE INDEX "devices_serialNumber_key" ON "devices"("serialNumber");

-- CreateIndex
CREATE INDEX "users_customerCategory_idx" ON "users"("customerCategory");

-- AddForeignKey
ALTER TABLE "household_profiles" ADD CONSTRAINT "household_profiles_userId_fkey" FOREIGN KEY ("userId") REFERENCES "users"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "cylinder_events" ADD CONSTRAINT "cylinder_events_cylinderId_fkey" FOREIGN KEY ("cylinderId") REFERENCES "cylinders"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "device_installations" ADD CONSTRAINT "device_installations_deviceId_fkey" FOREIGN KEY ("deviceId") REFERENCES "devices"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "device_calibrations" ADD CONSTRAINT "device_calibrations_deviceId_fkey" FOREIGN KEY ("deviceId") REFERENCES "devices"("id") ON DELETE CASCADE ON UPDATE CASCADE;


-- ── Price and stock history: every change of a listing, whichever code path made it ──
CREATE OR REPLACE FUNCTION record_listing_change() RETURNS trigger AS $$
DECLARE
  p_old DOUBLE PRECISION;
  p_new DOUBLE PRECISION;
BEGIN
  IF TG_OP = 'DELETE' THEN
    INSERT INTO "listing_changes" ("listingId", "vendorId", "branchId", "kind", "oldValue")
    VALUES (OLD."id", OLD."vendorId", OLD."branchId", 'deleted', CASE WHEN OLD."kind" = 'ACCESSORY' THEN OLD."price" ELSE OLD."pricePerKg" END);
    RETURN OLD;
  END IF;
  p_new := CASE WHEN NEW."kind" = 'ACCESSORY' THEN NEW."price" ELSE NEW."pricePerKg" END;
  IF TG_OP = 'INSERT' THEN
    INSERT INTO "listing_changes" ("listingId", "vendorId", "branchId", "kind", "newValue")
    VALUES (NEW."id", NEW."vendorId", NEW."branchId", 'created', p_new);
    INSERT INTO "listing_changes" ("listingId", "vendorId", "branchId", "kind", "newValue")
    VALUES (NEW."id", NEW."vendorId", NEW."branchId", 'stock', CASE WHEN NEW."inStock" THEN 1 ELSE 0 END);
    RETURN NEW;
  END IF;
  p_old := CASE WHEN OLD."kind" = 'ACCESSORY' THEN OLD."price" ELSE OLD."pricePerKg" END;
  IF p_old IS DISTINCT FROM p_new THEN
    INSERT INTO "listing_changes" ("listingId", "vendorId", "branchId", "kind", "oldValue", "newValue")
    VALUES (NEW."id", NEW."vendorId", NEW."branchId", 'price', p_old, p_new);
  END IF;
  IF OLD."inStock" IS DISTINCT FROM NEW."inStock" THEN
    INSERT INTO "listing_changes" ("listingId", "vendorId", "branchId", "kind", "oldValue", "newValue")
    VALUES (NEW."id", NEW."vendorId", NEW."branchId", 'stock', CASE WHEN OLD."inStock" THEN 1 ELSE 0 END, CASE WHEN NEW."inStock" THEN 1 ELSE 0 END);
  END IF;
  IF OLD."stockQty" IS DISTINCT FROM NEW."stockQty" THEN
    INSERT INTO "listing_changes" ("listingId", "vendorId", "branchId", "kind", "oldValue", "newValue")
    VALUES (NEW."id", NEW."vendorId", NEW."branchId", 'stock_qty', OLD."stockQty", NEW."stockQty");
  END IF;
  RETURN NEW;
END;
$$ LANGUAGE plpgsql;

CREATE TRIGGER "gas_listings_record_change"
AFTER INSERT OR UPDATE OR DELETE ON "gas_listings"
FOR EACH ROW EXECUTE FUNCTION record_listing_change();

-- A starting point for listings that already exist: their price and stock today, dated when they were listed.
INSERT INTO "listing_changes" ("listingId", "vendorId", "branchId", "kind", "newValue", "changedAt")
SELECT "id", "vendorId", "branchId", 'created', CASE WHEN "kind" = 'ACCESSORY' THEN "price" ELSE "pricePerKg" END, "createdAt" FROM "gas_listings";
INSERT INTO "listing_changes" ("listingId", "vendorId", "branchId", "kind", "newValue", "changedAt")
SELECT "id", "vendorId", "branchId", 'stock', CASE WHEN "inStock" THEN 1 ELSE 0 END, "createdAt" FROM "gas_listings";

-- ── Monitor online/offline history, for uptime ───────────────────────────────────
CREATE OR REPLACE FUNCTION record_device_status() RETURNS trigger AS $$
BEGIN
  IF TG_OP = 'INSERT' OR OLD."online" IS DISTINCT FROM NEW."online" THEN
    INSERT INTO "device_status_changes" ("deviceId", "online", "at") VALUES (NEW."deviceId", NEW."online", now());
  END IF;
  RETURN NEW;
END;
$$ LANGUAGE plpgsql;

CREATE TRIGGER "device_states_record_status"
AFTER INSERT OR UPDATE ON "device_states"
FOR EACH ROW EXECUTE FUNCTION record_device_status();
