-- Data Collation Framework, phase 4: forecasts (lib/forecasts.ts).
-- CreateEnum
CREATE TYPE "PredictionKind" AS ENUM ('DEPLETION', 'REFILL', 'CHURN', 'STOCKOUT', 'DEMAND_ORDERS', 'DEMAND_SERVICES', 'DEMAND_DELIVERIES');

-- CreateEnum
CREATE TYPE "PredictionStatus" AS ENUM ('OPEN', 'RESOLVED', 'EXPIRED');

-- AlterEnum
ALTER TYPE "AuditAction" ADD VALUE 'FORECASTS_RUN';

-- CreateTable
CREATE TABLE "predictions" (
    "id" TEXT NOT NULL,
    "kind" "PredictionKind" NOT NULL,
    "modelVersion" TEXT NOT NULL,
    "subjectType" TEXT NOT NULL,
    "subjectId" TEXT NOT NULL,
    "forecastAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "periodStart" TIMESTAMP(3) NOT NULL,
    "periodEnd" TIMESTAMP(3) NOT NULL,
    "predictedValue" DOUBLE PRECISION NOT NULL,
    "predictedDate" TIMESTAMP(3),
    "lowValue" DOUBLE PRECISION,
    "highValue" DOUBLE PRECISION,
    "confidence" "Confidence" NOT NULL DEFAULT 'LOW',
    "inputs" JSONB NOT NULL,
    "status" "PredictionStatus" NOT NULL DEFAULT 'OPEN',
    "actualValue" DOUBLE PRECISION,
    "actualDate" TIMESTAMP(3),
    "error" DOUBLE PRECISION,
    "resolvedAt" TIMESTAMP(3),
    "dedupeKey" TEXT NOT NULL,

    CONSTRAINT "predictions_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "predictions_dedupeKey_key" ON "predictions"("dedupeKey");

-- CreateIndex
CREATE INDEX "predictions_kind_status_forecastAt_idx" ON "predictions"("kind", "status", "forecastAt");

-- CreateIndex
CREATE INDEX "predictions_subjectType_subjectId_idx" ON "predictions"("subjectType", "subjectId");

