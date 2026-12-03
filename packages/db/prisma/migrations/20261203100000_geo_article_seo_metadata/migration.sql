-- Add native SEO metadata columns to GeoArticle (Issue #481)
ALTER TABLE "GeoArticle"
  ADD COLUMN IF NOT EXISTS "seoTitle" TEXT,
  ADD COLUMN IF NOT EXISTS "metaDescription" TEXT,
  ADD COLUMN IF NOT EXISTS "slug" TEXT;
