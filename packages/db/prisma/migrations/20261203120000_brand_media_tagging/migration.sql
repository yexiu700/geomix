-- GeoMix BrandMediaAsset universal tagging & pgvector semantic indexing migration.
-- Strictly forward-compatible and additive on both clean and existing databases.

-- ===================== 1. Create enums (idempotent) =====================
DO $$
BEGIN
    CREATE TYPE "MediaShotType" AS ENUM ('PRODUCT', 'DETAIL', 'SCENARIO', 'COMPARISON', 'PROOF', 'OTHER');
EXCEPTION
    WHEN duplicate_object THEN NULL;
END $$;

DO $$
BEGIN
    CREATE TYPE "MediaTagStatus" AS ENUM ('NONE', 'TAGGING', 'READY', 'FAILED');
EXCEPTION
    WHEN duplicate_object THEN NULL;
END $$;

-- ===================== 2. Extend BrandMediaAsset columns =====================
ALTER TABLE "BrandMediaAsset"
    ADD COLUMN IF NOT EXISTS "productLineId" TEXT,
    ADD COLUMN IF NOT EXISTS "shotType" "MediaShotType",
    ADD COLUMN IF NOT EXISTS "tags" TEXT[] NOT NULL DEFAULT ARRAY[]::TEXT[],
    ADD COLUMN IF NOT EXISTS "description" TEXT,
    ADD COLUMN IF NOT EXISTS "tagStatus" "MediaTagStatus" NOT NULL DEFAULT 'NONE',
    ADD COLUMN IF NOT EXISTS "embedding" vector(1024);

-- ===================== 3. Create indexes (including HNSW cosine vector index) =====================
CREATE INDEX IF NOT EXISTS "BrandMediaAsset_tenantId_brandId_productLineId_idx"
    ON "BrandMediaAsset"("tenantId", "brandId", "productLineId");

CREATE INDEX IF NOT EXISTS "BrandMediaAsset_tenantId_brandId_shotType_idx"
    ON "BrandMediaAsset"("tenantId", "brandId", "shotType");

CREATE INDEX IF NOT EXISTS "BrandMediaAsset_tenantId_brandId_tagStatus_idx"
    ON "BrandMediaAsset"("tenantId", "brandId", "tagStatus");

CREATE INDEX IF NOT EXISTS "idx_brand_media_asset_embedding"
    ON "BrandMediaAsset" USING hnsw ("embedding" vector_cosine_ops);

-- ===================== 4. Add foreign key to BrandProductLine =====================
DO $$
BEGIN
    IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'BrandMediaAsset_productLineId_fkey') THEN
        ALTER TABLE "BrandMediaAsset" ADD CONSTRAINT "BrandMediaAsset_productLineId_fkey"
            FOREIGN KEY ("productLineId") REFERENCES "BrandProductLine"("id") ON DELETE SET NULL ON UPDATE CASCADE;
    END IF;
END $$;
