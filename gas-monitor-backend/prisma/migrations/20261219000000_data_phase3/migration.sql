-- Data Collation Framework, phase 3: market intelligence (lib/marketIntel.ts).
-- CreateEnum
CREATE TYPE "DatasetReliability" AS ENUM ('HIGH', 'MEDIUM', 'LOW', 'UNKNOWN');

-- CreateEnum
CREATE TYPE "MarketSegment" AS ENUM ('LPG_HOUSEHOLDS', 'COMMERCIAL_LPG', 'RESTAURANTS_HOTELS', 'GAS_RETAILERS', 'GAS_STATIONS', 'DISTRIBUTORS', 'HOSPITALS_INSTITUTIONS', 'INDUSTRIAL', 'ACCESSORIES_CUSTOMERS', 'SERVICE_CUSTOMERS', 'LOGISTICS_CUSTOMERS', 'DEVICE_CUSTOMERS');

-- CreateEnum
CREATE TYPE "RevenueStream" AS ENUM ('DEVICE_SALES', 'GAS_MARKETPLACE', 'ACCESSORIES', 'SERVICES', 'LOGISTICS', 'SUBSCRIPTIONS');

-- CreateEnum
CREATE TYPE "Confidence" AS ENUM ('LOW', 'MEDIUM', 'HIGH');

-- CreateEnum
CREATE TYPE "OpportunityStatus" AS ENUM ('IDENTIFIED', 'EVALUATING', 'PURSUING', 'WON', 'DROPPED');

-- AlterEnum
ALTER TYPE "AuditAction" ADD VALUE 'MARKET_DATA_CHANGED';

-- AlterTable
ALTER TABLE "branches" ADD COLUMN     "lga" TEXT;

-- CreateTable
CREATE TABLE "external_datasets" (
    "id" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "publisher" TEXT NOT NULL,
    "originalSource" TEXT,
    "url" TEXT,
    "publishedAt" TIMESTAMP(3),
    "periodStart" TIMESTAMP(3),
    "periodEnd" TIMESTAMP(3),
    "coverage" TEXT NOT NULL,
    "populationCovered" TEXT,
    "methodology" TEXT,
    "units" TEXT,
    "updateFrequency" TEXT,
    "licence" TEXT,
    "reliability" "DatasetReliability" NOT NULL DEFAULT 'UNKNOWN',
    "limitations" TEXT,
    "createdByName" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "external_datasets_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "market_data_points" (
    "id" TEXT NOT NULL,
    "datasetId" TEXT NOT NULL,
    "metric" TEXT NOT NULL,
    "geoLevel" TEXT NOT NULL,
    "geography" TEXT NOT NULL,
    "value" DOUBLE PRECISION NOT NULL,
    "unit" TEXT NOT NULL,
    "period" TEXT NOT NULL,
    "notes" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "market_data_points_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "market_models" (
    "id" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "segment" "MarketSegment" NOT NULL,
    "stream" "RevenueStream" NOT NULL,
    "geoLevel" TEXT NOT NULL,
    "geography" TEXT NOT NULL,
    "year" INTEGER NOT NULL,
    "unitLabel" TEXT NOT NULL,
    "units" DOUBLE PRECISION NOT NULL,
    "unitsPointId" TEXT,
    "unitsAssumption" TEXT,
    "valuePerUnit" DOUBLE PRECISION NOT NULL,
    "valuePointId" TEXT,
    "valueAssumption" TEXT,
    "serviceableShare" DOUBLE PRECISION NOT NULL,
    "serviceableReason" TEXT NOT NULL,
    "obtainableShare" DOUBLE PRECISION NOT NULL,
    "obtainableReason" TEXT NOT NULL,
    "horizonYears" INTEGER NOT NULL DEFAULT 3,
    "methodology" TEXT,
    "confidence" "Confidence" NOT NULL DEFAULT 'LOW',
    "lastValidatedAt" TIMESTAMP(3),
    "validatedByName" TEXT,
    "createdByName" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "market_models_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "market_opportunities" (
    "id" TEXT NOT NULL,
    "type" TEXT NOT NULL,
    "title" TEXT NOT NULL,
    "state" TEXT,
    "location" TEXT,
    "segment" "MarketSegment",
    "supportingData" TEXT NOT NULL,
    "estimatedDemand" TEXT,
    "estimatedValueNaira" DOUBLE PRECISION,
    "confidence" "Confidence" NOT NULL DEFAULT 'LOW',
    "recommendedAction" TEXT NOT NULL,
    "responsibleTeam" TEXT,
    "status" "OpportunityStatus" NOT NULL DEFAULT 'IDENTIFIED',
    "outcome" TEXT,
    "signalKey" TEXT,
    "createdByName" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "market_opportunities_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "marketing_spend" (
    "id" TEXT NOT NULL,
    "channel" TEXT NOT NULL,
    "campaignName" TEXT NOT NULL,
    "sourceKey" TEXT,
    "campaignKey" TEXT,
    "state" TEXT,
    "periodStart" TIMESTAMP(3) NOT NULL,
    "periodEnd" TIMESTAMP(3) NOT NULL,
    "amountNaira" DOUBLE PRECISION NOT NULL,
    "leads" INTEGER,
    "notes" TEXT,
    "createdByName" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "marketing_spend_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "market_data_points_metric_geography_idx" ON "market_data_points"("metric", "geography");

-- CreateIndex
CREATE INDEX "market_data_points_datasetId_idx" ON "market_data_points"("datasetId");

-- CreateIndex
CREATE INDEX "market_models_segment_stream_idx" ON "market_models"("segment", "stream");

-- CreateIndex
CREATE INDEX "market_opportunities_status_createdAt_idx" ON "market_opportunities"("status", "createdAt");

-- CreateIndex
CREATE INDEX "marketing_spend_periodStart_periodEnd_idx" ON "marketing_spend"("periodStart", "periodEnd");

-- AddForeignKey
ALTER TABLE "market_data_points" ADD CONSTRAINT "market_data_points_datasetId_fkey" FOREIGN KEY ("datasetId") REFERENCES "external_datasets"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

