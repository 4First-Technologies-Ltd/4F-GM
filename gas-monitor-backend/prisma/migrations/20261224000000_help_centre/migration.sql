-- Help centre: articles, what people searched for, and questions put to the help assistant.
ALTER TYPE "AuditAction" ADD VALUE 'HELP_CHANGED';

CREATE TYPE "HelpAudience" AS ENUM ('ALL', 'CONSUMER', 'VENDOR', 'STAFF', 'RIDER', 'COMPANY');

CREATE TABLE "help_articles" (
    "id" TEXT NOT NULL,
    "slug" TEXT NOT NULL,
    "audience" "HelpAudience" NOT NULL DEFAULT 'ALL',
    "category" TEXT NOT NULL,
    "title" TEXT NOT NULL,
    "summary" TEXT NOT NULL,
    "body" TEXT NOT NULL,
    "screen" TEXT,
    "keywords" TEXT[] DEFAULT ARRAY[]::TEXT[],
    "sortOrder" INTEGER NOT NULL DEFAULT 100,
    "published" BOOLEAN NOT NULL DEFAULT true,
    "origin" TEXT NOT NULL DEFAULT 'SEED',
    "helpfulYes" INTEGER NOT NULL DEFAULT 0,
    "helpfulNo" INTEGER NOT NULL DEFAULT 0,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,
    "updatedBy" TEXT,
    CONSTRAINT "help_articles_pkey" PRIMARY KEY ("id")
);
CREATE UNIQUE INDEX "help_articles_slug_key" ON "help_articles"("slug");
CREATE INDEX "help_articles_published_audience_idx" ON "help_articles"("published", "audience");

CREATE TABLE "help_searches" (
    "id" TEXT NOT NULL,
    "query" TEXT NOT NULL,
    "audience" TEXT,
    "resultCount" INTEGER NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "help_searches_pkey" PRIMARY KEY ("id")
);
CREATE INDEX "help_searches_createdAt_idx" ON "help_searches"("createdAt");

CREATE TABLE "help_questions" (
    "id" TEXT NOT NULL,
    "question" TEXT NOT NULL,
    "audience" TEXT,
    "answered" BOOLEAN NOT NULL,
    "sources" TEXT[] DEFAULT ARRAY[]::TEXT[],
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "help_questions_pkey" PRIMARY KEY ("id")
);
CREATE INDEX "help_questions_createdAt_idx" ON "help_questions"("createdAt");
