-- Vendor staff roles (lib/vendorAccess.ts). A business invites any number of staff, each
-- with a role (a set of permissions) and a scope (every branch or chosen branches).
-- Replaces branch_staff, whose rows are copied below; branch_staff itself is kept for one
-- release so the copy can be checked, and is written by nothing from now on.

-- AlterTable
ALTER TABLE "users" ADD COLUMN "activeVendorStaffId" TEXT;

-- CreateTable
CREATE TABLE "vendor_roles" (
    "id" TEXT NOT NULL,
    "vendorId" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "description" TEXT,
    "permissions" TEXT[],
    "presetKey" TEXT,
    "archivedAt" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "vendor_roles_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "vendor_staff" (
    "id" TEXT NOT NULL,
    "vendorId" TEXT NOT NULL,
    "email" TEXT NOT NULL,
    "userId" TEXT,
    "roleId" TEXT NOT NULL,
    "allBranches" BOOLEAN NOT NULL DEFAULT false,
    "status" "StaffStatus" NOT NULL DEFAULT 'INVITED',
    "tokenHash" TEXT,
    "expiresAt" TIMESTAMP(3) NOT NULL,
    "invitedById" TEXT,
    "revokedAt" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "vendor_staff_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "vendor_staff_branches" (
    "staffId" TEXT NOT NULL,
    "branchId" TEXT NOT NULL,

    CONSTRAINT "vendor_staff_branches_pkey" PRIMARY KEY ("staffId","branchId")
);

-- CreateIndex
CREATE INDEX "vendor_roles_vendorId_idx" ON "vendor_roles"("vendorId");
-- Live role names are unique per business, ignoring case. Archived roles keep their name.
-- Prisma cannot express a partial index, so it exists only here.
CREATE UNIQUE INDEX "vendor_roles_vendorId_name_live_key" ON "vendor_roles"("vendorId", lower("name")) WHERE "archivedAt" IS NULL;
CREATE UNIQUE INDEX "vendor_staff_tokenHash_key" ON "vendor_staff"("tokenHash");
CREATE INDEX "vendor_staff_userId_idx" ON "vendor_staff"("userId");
CREATE INDEX "vendor_staff_roleId_idx" ON "vendor_staff"("roleId");
CREATE UNIQUE INDEX "vendor_staff_vendorId_email_key" ON "vendor_staff"("vendorId", "email");
CREATE INDEX "vendor_staff_branches_branchId_idx" ON "vendor_staff_branches"("branchId");

-- AddForeignKey
ALTER TABLE "vendor_roles" ADD CONSTRAINT "vendor_roles_vendorId_fkey" FOREIGN KEY ("vendorId") REFERENCES "vendor_profiles"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "vendor_staff" ADD CONSTRAINT "vendor_staff_vendorId_fkey" FOREIGN KEY ("vendorId") REFERENCES "vendor_profiles"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "vendor_staff" ADD CONSTRAINT "vendor_staff_userId_fkey" FOREIGN KEY ("userId") REFERENCES "users"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "vendor_staff" ADD CONSTRAINT "vendor_staff_roleId_fkey" FOREIGN KEY ("roleId") REFERENCES "vendor_roles"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "vendor_staff_branches" ADD CONSTRAINT "vendor_staff_branches_staffId_fkey" FOREIGN KEY ("staffId") REFERENCES "vendor_staff"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "vendor_staff_branches" ADD CONSTRAINT "vendor_staff_branches_branchId_fkey" FOREIGN KEY ("branchId") REFERENCES "branches"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- ── Copy the existing branch managers ─────────────────────────────────────────
-- Every business with managers gets the "Branch manager" preset role, with the same rights
-- managers had: see and accept/reject orders, switch stock, pause orders.
-- Keep the permission list in step with PRESETS.BRANCH_MANAGER in lib/vendorAccess.ts.
INSERT INTO "vendor_roles" ("id", "vendorId", "name", "description", "permissions", "presetKey", "createdAt", "updatedAt")
SELECT gen_random_uuid()::text, v."vendorId", 'Branch manager',
       'Runs the orders and stock of their branches.',
       ARRAY['orders.view', 'orders.respond', 'stock.update', 'branches.pause'],
       'BRANCH_MANAGER', CURRENT_TIMESTAMP, CURRENT_TIMESTAMP
FROM (SELECT DISTINCT b."vendorId" FROM "branch_staff" s JOIN "branches" b ON b."id" = s."branchId") v;

-- One staff row per business + email (a manager of three branches becomes one person with
-- three branches). Active anywhere = active; else invited if any invite; else revoked.
-- A person with several pending invites keeps the newest link; the owner can resend.
WITH rows AS (
  SELECT s.*, b."vendorId", lower(s."email") AS em
  FROM "branch_staff" s JOIN "branches" b ON b."id" = s."branchId"
), merged AS (
  SELECT "vendorId", em,
         CASE WHEN bool_or("status" = 'ACTIVE') THEN 'ACTIVE'
              WHEN bool_or("status" = 'INVITED') THEN 'INVITED'
              ELSE 'REVOKED' END AS st,
         (array_agg("userId" ORDER BY ("status" = 'ACTIVE') DESC, "updatedAt" DESC) FILTER (WHERE "userId" IS NOT NULL))[1] AS uid,
         (array_agg("tokenHash" ORDER BY "updatedAt" DESC) FILTER (WHERE "status" = 'INVITED' AND "tokenHash" IS NOT NULL))[1] AS th,
         max("expiresAt") AS exp,
         min("createdAt") AS created
  FROM rows
  GROUP BY "vendorId", em
)
INSERT INTO "vendor_staff" ("id", "vendorId", "email", "userId", "roleId", "allBranches", "status", "tokenHash", "expiresAt", "revokedAt", "createdAt", "updatedAt")
SELECT gen_random_uuid()::text, m."vendorId", m.em, m.uid, r."id", false, m.st::"StaffStatus",
       CASE WHEN m.st = 'INVITED' THEN m.th ELSE NULL END,
       m.exp,
       CASE WHEN m.st = 'REVOKED' THEN CURRENT_TIMESTAMP ELSE NULL END,
       m.created, CURRENT_TIMESTAMP
FROM merged m
JOIN "vendor_roles" r ON r."vendorId" = m."vendorId" AND r."presetKey" = 'BRANCH_MANAGER';

-- Their branches: the ones they run or are still invited to (an expired invite to another
-- branch does not become access). Revoked people keep their old branches as history.
INSERT INTO "vendor_staff_branches" ("staffId", "branchId")
SELECT DISTINCT vs."id", s."branchId"
FROM "branch_staff" s
JOIN "branches" b ON b."id" = s."branchId"
JOIN "vendor_staff" vs ON vs."vendorId" = b."vendorId" AND vs."email" = lower(s."email")
WHERE vs."status" = 'REVOKED'
   OR s."status" = 'ACTIVE'
   OR (s."status" = 'INVITED' AND (vs."status" = 'INVITED' OR s."expiresAt" > CURRENT_TIMESTAMP));
