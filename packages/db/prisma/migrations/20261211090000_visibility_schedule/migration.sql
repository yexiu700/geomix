-- GeoMix scheduled visibility monitoring migration (Issue #516).
-- Strictly forward-compatible and additive on both clean and existing databases.

-- ===================== 1. Extend & create enums =====================
ALTER TYPE "VisibilityTriggerType" ADD VALUE IF NOT EXISTS 'SCHEDULED';

DO $$
BEGIN
    IF NOT EXISTS (SELECT 1 FROM pg_type WHERE typname = 'VisibilityScheduleCadence') THEN
        CREATE TYPE "VisibilityScheduleCadence" AS ENUM ('WEEKLY', 'BIWEEKLY', 'MONTHLY');
    END IF;
END $$;

-- ===================== 2. Create VisibilitySchedule table =====================
CREATE TABLE IF NOT EXISTS "VisibilitySchedule" (
    "id" TEXT NOT NULL,
    "tenantId" TEXT NOT NULL,
    "brandId" TEXT NOT NULL,
    "brandMarketId" TEXT NOT NULL,
    "enabled" BOOLEAN NOT NULL DEFAULT false,
    "cadence" "VisibilityScheduleCadence" NOT NULL DEFAULT 'WEEKLY',
    "dayOfWeek" INTEGER NOT NULL DEFAULT 5,
    "hour" INTEGER NOT NULL DEFAULT 12,
    "minute" INTEGER NOT NULL DEFAULT 0,
    "timezone" TEXT NOT NULL DEFAULT 'Asia/Shanghai',
    "productLineIds" TEXT[] NOT NULL DEFAULT ARRAY[]::TEXT[],
    "engines" TEXT[] NOT NULL DEFAULT ARRAY[]::TEXT[],
    "nextRunAt" TIMESTAMP(3),
    "lastTriggeredAt" TIMESTAMP(3),
    "lastStatus" TEXT,
    "lastSkipReason" TEXT,
    "consecutiveSkips" INTEGER NOT NULL DEFAULT 0,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "VisibilitySchedule_pkey" PRIMARY KEY ("id")
);

-- ===================== 3. Create indexes =====================
CREATE UNIQUE INDEX IF NOT EXISTS "VisibilitySchedule_brandId_brandMarketId_key"
    ON "VisibilitySchedule"("brandId", "brandMarketId");

CREATE INDEX IF NOT EXISTS "VisibilitySchedule_enabled_nextRunAt_idx"
    ON "VisibilitySchedule"("enabled", "nextRunAt");

CREATE INDEX IF NOT EXISTS "VisibilitySchedule_tenantId_brandId_idx"
    ON "VisibilitySchedule"("tenantId", "brandId");

-- ===================== 4. Add foreign keys =====================
DO $$
BEGIN
    IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'VisibilitySchedule_tenantId_fkey') THEN
        ALTER TABLE "VisibilitySchedule" ADD CONSTRAINT "VisibilitySchedule_tenantId_fkey"
            FOREIGN KEY ("tenantId") REFERENCES "Tenant"("id") ON DELETE CASCADE ON UPDATE CASCADE;
    END IF;
    IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'VisibilitySchedule_brandId_fkey') THEN
        ALTER TABLE "VisibilitySchedule" ADD CONSTRAINT "VisibilitySchedule_brandId_fkey"
            FOREIGN KEY ("brandId") REFERENCES "Brand"("id") ON DELETE CASCADE ON UPDATE CASCADE;
    END IF;
    IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'VisibilitySchedule_brandMarketId_fkey') THEN
        ALTER TABLE "VisibilitySchedule" ADD CONSTRAINT "VisibilitySchedule_brandMarketId_fkey"
            FOREIGN KEY ("brandMarketId") REFERENCES "BrandMarket"("id") ON DELETE CASCADE ON UPDATE CASCADE;
    END IF;
END $$;
