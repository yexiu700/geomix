-- GeoMix scheduled visibility auto-report & Feishu webhook push migration (Issue #518).
-- Strictly forward-compatible and additive on both clean and existing databases.

-- ===================== 1. Extend VisibilityRun with scheduleBatchId =====================
ALTER TABLE "VisibilityRun"
    ADD COLUMN IF NOT EXISTS "scheduleBatchId" TEXT;

CREATE INDEX IF NOT EXISTS "VisibilityRun_tenantId_scheduleBatchId_idx"
    ON "VisibilityRun"("tenantId", "scheduleBatchId");

-- ===================== 2. Extend VisibilitySchedule with auto-report & Feishu fields =====================
ALTER TABLE "VisibilitySchedule"
    ADD COLUMN IF NOT EXISTS "autoReportEnabled" BOOLEAN NOT NULL DEFAULT false,
    ADD COLUMN IF NOT EXISTS "reportTitlePrefix" TEXT,
    ADD COLUMN IF NOT EXISTS "feishuWebhookEnc" TEXT,
    ADD COLUMN IF NOT EXISTS "feishuSecretEnc" TEXT,
    ADD COLUMN IF NOT EXISTS "lastReportBatchId" TEXT,
    ADD COLUMN IF NOT EXISTS "lastReportId" TEXT,
    ADD COLUMN IF NOT EXISTS "lastReportPushStatus" TEXT,
    ADD COLUMN IF NOT EXISTS "lastReportPushError" TEXT,
    ADD COLUMN IF NOT EXISTS "lastReportPushedAt" TIMESTAMP(3),
    ADD COLUMN IF NOT EXISTS "lastReportShareUrl" TEXT;
