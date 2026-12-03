-- NDPA consents (ported from GoBuyMe). Existing accounts keep receiving marketing
-- (they were never asked), recorded as a legacy opt-in with no consent time.
-- New accounts default to false: consent must be an unticked choice.
ALTER TABLE "users" ADD COLUMN "marketingOptIn" BOOLEAN NOT NULL DEFAULT true;
ALTER TABLE "users" ALTER COLUMN "marketingOptIn" SET DEFAULT false;
ALTER TABLE "users" ADD COLUMN "marketingConsentAt" TIMESTAMP(3);
ALTER TABLE "users" ADD COLUMN "marketingConsentSource" TEXT;
ALTER TABLE "users" ADD COLUMN "ageConfirmedAt" TIMESTAMP(3);
ALTER TABLE "users" ADD COLUMN "analyticsOptIn" BOOLEAN NOT NULL DEFAULT true;
