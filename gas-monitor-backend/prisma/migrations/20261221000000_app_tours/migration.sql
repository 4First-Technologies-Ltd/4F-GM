-- In-app guided tours: progress per account, and admin settings per tour.
ALTER TYPE "AuditAction" ADD VALUE 'TOUR_CHANGED';

CREATE TYPE "TourStatus" AS ENUM ('IN_PROGRESS', 'COMPLETED', 'SKIPPED');

CREATE TABLE "tour_progress" (
    "userId" TEXT NOT NULL,
    "tourId" TEXT NOT NULL,
    "status" "TourStatus" NOT NULL DEFAULT 'IN_PROGRESS',
    "step" INTEGER NOT NULL DEFAULT 0,
    "startedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "completedAt" TIMESTAMP(3),
    "updatedAt" TIMESTAMP(3) NOT NULL,
    CONSTRAINT "tour_progress_pkey" PRIMARY KEY ("userId","tourId")
);
CREATE INDEX "tour_progress_tourId_status_idx" ON "tour_progress"("tourId", "status");
ALTER TABLE "tour_progress" ADD CONSTRAINT "tour_progress_userId_fkey" FOREIGN KEY ("userId") REFERENCES "users"("id") ON DELETE CASCADE ON UPDATE CASCADE;

CREATE TABLE "tour_configs" (
    "tourId" TEXT NOT NULL,
    "enabled" BOOLEAN NOT NULL DEFAULT true,
    "steps" JSONB,
    "restartAt" TIMESTAMP(3),
    "updatedAt" TIMESTAMP(3) NOT NULL,
    "updatedBy" TEXT,
    CONSTRAINT "tour_configs_pkey" PRIMARY KEY ("tourId")
);
