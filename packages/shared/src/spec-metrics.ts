/**
 * Shared specification and measurement pattern extracted into a leaf module
 * so both GEO delivery scoring and the AI-taste fact-lock engine consume it
 * without introducing circular dependencies in `@geomix/shared`.
 */

export const SPEC_METRIC_RE =
  /\b\d+(?:\.\d+)?[\s-]*(?:W|dB|dBA|TB|GB|MB\/s|GB\/s|GbE|Wh|mAh|mm|cm|kg|ms|Hz|GHz|nm|lm|RPM|USD|bays?|years?|yrs?|hours?|hrs?|cycles?)\b|\b\d+(?:\.\d+)?\s*(?:%|℃|°C)|(?<!\d)\d+(?:\.\d+)?\s*(?:瓦|分贝|盘位|年|小时|元|万元|倍|千兆|万兆)|\b(?:ISO\s*\d+|UL\s*\d*|CE|FCC|RoHS|DDR[45]|NVMe|RAID\s*\d+|N\d{3,4}|IP\d{2}|4K|LiFePO4)\b/gi;

/**
 * Extracts normalized specification tokens (e.g., `28dB` / `28 dB` -> `28db`)
 * in order of first appearance.
 */
export function extractSpecTokens(text: string): string[] {
  if (!text) return [];
  const re = new RegExp(SPEC_METRIC_RE.source, SPEC_METRIC_RE.flags);
  const seen = new Set<string>();
  const out: string[] = [];
  let match: RegExpExecArray | null;
  while ((match = re.exec(text)) !== null) {
    const normalized = match[0].toLowerCase().replace(/[\s-]+/g, '');
    if (normalized && !seen.has(normalized)) {
      seen.add(normalized);
      out.push(normalized);
    }
  }
  return out;
}
