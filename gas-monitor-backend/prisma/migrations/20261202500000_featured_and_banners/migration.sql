-- Featured listings/services and marketplace banners.

-- AlterEnum
ALTER TYPE "AuditAction" ADD VALUE 'FEATURED_CHANGED';
ALTER TYPE "AuditAction" ADD VALUE 'BANNER_CHANGED';

-- CreateEnum
CREATE TYPE "BannerPlacement" AS ENUM ('MARKETPLACE', 'SERVICES');

-- AlterTable
ALTER TABLE "gas_listings" ADD COLUMN "featuredUntil" TIMESTAMP(3);
ALTER TABLE "service_listings" ADD COLUMN "featuredUntil" TIMESTAMP(3);

-- CreateTable
CREATE TABLE "marketplace_banners" (
    "id" TEXT NOT NULL,
    "placement" "BannerPlacement" NOT NULL DEFAULT 'MARKETPLACE',
    "title" TEXT NOT NULL,
    "body" TEXT,
    "imageKey" TEXT,
    "linkUrl" TEXT,
    "linkLabel" TEXT,
    "startsAt" TIMESTAMP(3),
    "endsAt" TIMESTAMP(3),
    "isActive" BOOLEAN NOT NULL DEFAULT true,
    "sortOrder" INTEGER NOT NULL DEFAULT 0,
    "createdByName" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "marketplace_banners_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "marketplace_banners_placement_isActive_idx" ON "marketplace_banners"("placement", "isActive");
