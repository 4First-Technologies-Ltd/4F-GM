-- Data Collation Framework, phase 1: the common event log (lib/dataEvents.ts, lib/dataCollector.ts).
CREATE TYPE "DataClass" AS ENUM ('ACTUAL', 'MEASURED', 'VERIFIED', 'REPORTED', 'ESTIMATED', 'PREDICTED', 'EXTERNAL', 'UNVERIFIED');

CREATE TABLE "data_events" (
    "id" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "schemaVersion" INTEGER NOT NULL DEFAULT 1,
    "occurredAt" TIMESTAMP(3) NOT NULL,
    "recordedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "actorId" TEXT,
    "actorType" TEXT NOT NULL,
    "customerId" TEXT,
    "deviceId" TEXT,
    "entityType" TEXT,
    "entityId" TEXT,
    "sourceModule" TEXT NOT NULL,
    "status" TEXT,
    "state" TEXT,
    "city" TEXT,
    "classification" "DataClass" NOT NULL DEFAULT 'ACTUAL',
    "properties" JSONB,
    "backfilled" BOOLEAN NOT NULL DEFAULT false,
    "dedupeKey" TEXT NOT NULL,
    CONSTRAINT "data_events_pkey" PRIMARY KEY ("id")
);

CREATE UNIQUE INDEX "data_events_dedupeKey_key" ON "data_events"("dedupeKey");
CREATE INDEX "data_events_name_occurredAt_idx" ON "data_events"("name", "occurredAt");
CREATE INDEX "data_events_customerId_occurredAt_idx" ON "data_events"("customerId", "occurredAt");
CREATE INDEX "data_events_entityType_entityId_idx" ON "data_events"("entityType", "entityId");
CREATE INDEX "data_events_occurredAt_idx" ON "data_events"("occurredAt");

-- Admin audit for the Data intelligence page.
ALTER TYPE "AuditAction" ADD VALUE 'DATA_COLLECTED';
ALTER TYPE "AuditAction" ADD VALUE 'DATA_EXPORTED';
