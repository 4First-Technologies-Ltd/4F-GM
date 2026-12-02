-- Sign in with Google and Sign in with Apple (lib/socialAuth.ts).
ALTER TABLE "users" ADD COLUMN "passwordSet" BOOLEAN NOT NULL DEFAULT true;
ALTER TABLE "users" ADD COLUMN "googleId" TEXT;
ALTER TABLE "users" ADD COLUMN "appleId" TEXT;
ALTER TABLE "users" ADD COLUMN "appleRefreshToken" TEXT;

CREATE UNIQUE INDEX "users_googleId_key" ON "users"("googleId");
CREATE UNIQUE INDEX "users_appleId_key" ON "users"("appleId");
