-- Add Xiaohongshu (XIAOHONGSHU_EXT) L2 Chrome extension provider to ChannelProvider enum.
-- Strictly forward-compatible and additive on clean and existing GeoMix databases.

ALTER TYPE "ChannelProvider" ADD VALUE IF NOT EXISTS 'XIAOHONGSHU_EXT';
