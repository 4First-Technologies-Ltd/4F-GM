-- Lead finder (prospects from Google Places) and lead broadcasts with an opt-out list (ported from GoBuyMe).
-- CreateEnum
CREATE TYPE "ProspectStatus" AS ENUM ('NEW', 'ADDED', 'DISMISSED', 'ALREADY_VENDOR');

-- CreateEnum
CREATE TYPE "OutreachChannel" AS ENUM ('SMS', 'EMAIL');

-- CreateEnum
CREATE TYPE "LeadBroadcastStatus" AS ENUM ('SENDING', 'SENT', 'FAILED');

-- AlterEnum
ALTER TYPE "LeadSource" ADD VALUE 'PROSPECTING';

-- AlterTable
ALTER TABLE "leads" ADD COLUMN     "address" TEXT,
ADD COLUMN     "facebook" TEXT,
ADD COLUMN     "instagram" TEXT,
ADD COLUMN     "lastOutreachAt" TIMESTAMP(3),
ADD COLUMN     "optedOutAt" TIMESTAMP(3),
ADD COLUMN     "stopCode" TEXT,
ADD COLUMN     "website" TEXT,
ADD COLUMN     "whatsapp" TEXT;

-- CreateTable
CREATE TABLE "prospects" (
    "id" TEXT NOT NULL,
    "placeId" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "address" TEXT,
    "city" TEXT,
    "area" TEXT,
    "lat" DOUBLE PRECISION,
    "lng" DOUBLE PRECISION,
    "phone" TEXT,
    "website" TEXT,
    "mapsUrl" TEXT,
    "rating" DOUBLE PRECISION,
    "reviewCount" INTEGER,
    "emails" TEXT[],
    "whatsapp" TEXT,
    "instagram" TEXT,
    "facebook" TEXT,
    "score" INTEGER NOT NULL DEFAULT 0,
    "reasons" JSONB NOT NULL DEFAULT '[]',
    "status" "ProspectStatus" NOT NULL DEFAULT 'NEW',
    "matchedVendorId" TEXT,
    "leadId" TEXT,
    "searchQuery" TEXT NOT NULL,
    "foundByName" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "prospects_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "prospect_searches" (
    "id" TEXT NOT NULL,
    "query" TEXT NOT NULL,
    "results" INTEGER NOT NULL,
    "calls" INTEGER NOT NULL,
    "byName" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "prospect_searches_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "lead_broadcasts" (
    "id" TEXT NOT NULL,
    "channel" "OutreachChannel" NOT NULL,
    "subject" TEXT,
    "body" TEXT NOT NULL,
    "audience" JSONB NOT NULL,
    "status" "LeadBroadcastStatus" NOT NULL DEFAULT 'SENDING',
    "total" INTEGER NOT NULL DEFAULT 0,
    "sent" INTEGER NOT NULL DEFAULT 0,
    "skipped" INTEGER NOT NULL DEFAULT 0,
    "failed" INTEGER NOT NULL DEFAULT 0,
    "skipReasons" JSONB NOT NULL DEFAULT '{}',
    "createdById" TEXT NOT NULL,
    "createdByName" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "finishedAt" TIMESTAMP(3),

    CONSTRAINT "lead_broadcasts_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "lead_broadcast_recipients" (
    "id" TEXT NOT NULL,
    "broadcastId" TEXT NOT NULL,
    "leadId" TEXT NOT NULL,
    "status" TEXT NOT NULL,
    "reason" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "lead_broadcast_recipients_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "outreach_suppressions" (
    "id" TEXT NOT NULL,
    "key" TEXT NOT NULL,
    "reason" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "outreach_suppressions_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "prospects_placeId_key" ON "prospects"("placeId");

-- CreateIndex
CREATE UNIQUE INDEX "prospects_leadId_key" ON "prospects"("leadId");

-- CreateIndex
CREATE INDEX "prospects_status_score_idx" ON "prospects"("status", "score");

-- CreateIndex
CREATE INDEX "prospect_searches_createdAt_idx" ON "prospect_searches"("createdAt");

-- CreateIndex
CREATE INDEX "lead_broadcast_recipients_broadcastId_idx" ON "lead_broadcast_recipients"("broadcastId");

-- CreateIndex
CREATE INDEX "lead_broadcast_recipients_leadId_createdAt_idx" ON "lead_broadcast_recipients"("leadId", "createdAt");

-- CreateIndex
CREATE UNIQUE INDEX "outreach_suppressions_key_key" ON "outreach_suppressions"("key");

-- CreateIndex
CREATE UNIQUE INDEX "leads_stopCode_key" ON "leads"("stopCode");

-- AddForeignKey
ALTER TABLE "prospects" ADD CONSTRAINT "prospects_leadId_fkey" FOREIGN KEY ("leadId") REFERENCES "leads"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "lead_broadcast_recipients" ADD CONSTRAINT "lead_broadcast_recipients_broadcastId_fkey" FOREIGN KEY ("broadcastId") REFERENCES "lead_broadcasts"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "lead_broadcast_recipients" ADD CONSTRAINT "lead_broadcast_recipients_leadId_fkey" FOREIGN KEY ("leadId") REFERENCES "leads"("id") ON DELETE CASCADE ON UPDATE CASCADE;

