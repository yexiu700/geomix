/**
 * Shared specification and measurement pattern extracted into a leaf module
 * so both GEO delivery scoring and the AI-taste fact-lock engine consume it
 * without introducing circular dependencies in `@geomix/shared`.
 */

export const SPEC_METRIC_RE =
  /(?:US\$|HK\$|NT\$|CA\$|AU\$|S\$|[$€£¥￥])(?:\d{1,3}(?:,\d{3})+|\d+)(?:\.\d+)?|\b(?:USD|EUR|GBP|JPY|CNY|RMB|HKD|SGD|CAD|AUD|KRW|CHF)[ \t]{0,2}(?:\d{1,3}(?:,\d{3})+|\d+)(?:\.\d+)?\b|\b\d+(?:\.\d+)?[ \t-]{0,2}(?:W|dB|dBA|TB|GB|MB\/s|GB\/s|Mbps|Gbps|Kbps|GbE|Wh|mAh|mm|cm|km|m|ft|inch(?:es)?|kg|mg|g|oz|lbs?|mL|L|ms|Hz|kHz|MHz|GHz|fps|nits?|bit|nm|lm|RPM|USD|EUR|GBP|JPY|CNY|RMB|HKD|SGD|CAD|AUD|KRW|CHF|bays?|years?|yrs?|months?|weeks?|days?|hours?|hrs?|min(?:s|utes?)?|sec(?:s|onds?)?|cycles?)\b|\b\d+(?:\.\d+)?[ \t]{0,2}(?:%|℃|°C)|(?<!\d)\d+(?:\.\d+)?[ \t]{0,2}(?:瓦|分贝|盘位|年|个月|周|天|小时|分钟|秒|元|万元|美元|欧元|英镑|日元|港币|倍|千兆|万兆|克|毫克|千克|公斤|斤|毫米|厘米|米|公里|千米|英寸|尼特|流明|毫升|升)|\b(?:ISO[ \t]{0,2}\d+|UL[ \t]{0,2}\d*|CE|FCC|RoHS|CCC|DDR[45]|LPDDR[45]X?|NVMe|PCIe[ \t]{0,2}\d(?:\.\d)?|RAID[ \t]{0,2}\d+|N\d{3,4}|IP[X\d]\dK?|4K|8K|1080p|LiFePO4|Wi-?Fi[ \t]{0,2}\d+[A-Za-z]?|Bluetooth[ \t]{0,2}\d(?:\.\d)?)\b|蓝牙[ \t]{0,2}\d(?:\.\d)?/gi;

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
