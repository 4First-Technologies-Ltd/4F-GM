-- Accessories as a second kind of listing (fixed price, stock, gallery, specs).
-- Every existing row is a gas listing, which the default gives it.

-- CreateEnum
CREATE TYPE "ListingKind" AS ENUM ('GAS', 'ACCESSORY');
CREATE TYPE "AccessoryCategory" AS ENUM ('CYLINDER', 'REGULATOR', 'HOSE', 'BURNER', 'COOKER', 'VALVE', 'SAFETY', 'OTHER');

-- AlterTable
ALTER TABLE "gas_listings"
  ADD COLUMN "kind" "ListingKind" NOT NULL DEFAULT 'GAS',
  ADD COLUMN "title" TEXT,
  ADD COLUMN "accessoryCategory" "AccessoryCategory",
  ADD COLUMN "brand" TEXT,
  ADD COLUMN "price" DOUBLE PRECISION,
  ADD COLUMN "stockQty" INTEGER,
  ADD COLUMN "description" TEXT,
  ADD COLUMN "imageKeys" TEXT[] DEFAULT ARRAY[]::TEXT[],
  ADD COLUMN "specs" JSONB;

ALTER TABLE "orders" ADD COLUMN "stockDeducted" BOOLEAN NOT NULL DEFAULT false;

-- CreateIndex
CREATE INDEX "gas_listings_kind_accessoryCategory_idx" ON "gas_listings"("kind", "accessoryCategory");
