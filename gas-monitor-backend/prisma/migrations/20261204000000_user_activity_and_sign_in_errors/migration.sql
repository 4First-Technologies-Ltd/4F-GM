-- Who did what: customers, vendors, riders, companies and branch managers (admins stay in audit_logs).
CREATE TABLE "user_activity_logs" (
    "id" TEXT NOT NULL,
    "userId" TEXT NOT NULL,
    "actorName" TEXT NOT NULL,
    "actorEmail" TEXT NOT NULL,
    "actorRole" "Role" NOT NULL,
    "action" TEXT NOT NULL,
    "resource" TEXT NOT NULL,
    "resourceId" TEXT,
    "summary" TEXT NOT NULL,
    "metadata" JSONB,
    "client" TEXT,
    "ipAddress" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "user_activity_logs_pkey" PRIMARY KEY ("id")
);
CREATE INDEX "user_activity_logs_createdAt_idx" ON "user_activity_logs"("createdAt");
CREATE INDEX "user_activity_logs_userId_createdAt_idx" ON "user_activity_logs"("userId", "createdAt");
CREATE INDEX "user_activity_logs_action_createdAt_idx" ON "user_activity_logs"("action", "createdAt");
CREATE INDEX "user_activity_logs_resource_resourceId_idx" ON "user_activity_logs"("resource", "resourceId");

-- Failed Google / Apple sign-ins with the provider's real error, for admins.
CREATE TABLE "sign_in_errors" (
    "id" TEXT NOT NULL,
    "provider" TEXT NOT NULL,
    "platform" TEXT NOT NULL,
    "stage" TEXT NOT NULL,
    "code" TEXT,
    "message" TEXT NOT NULL,
    "detail" TEXT,
    "appVersion" TEXT,
    "buildNumber" TEXT,
    "osVersion" TEXT,
    "deviceModel" TEXT,
    "email" TEXT,
    "userId" TEXT,
    "ipAddress" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "sign_in_errors_pkey" PRIMARY KEY ("id")
);
CREATE INDEX "sign_in_errors_createdAt_idx" ON "sign_in_errors"("createdAt");
CREATE INDEX "sign_in_errors_provider_platform_createdAt_idx" ON "sign_in_errors"("provider", "platform", "createdAt");
