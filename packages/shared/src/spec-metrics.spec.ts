import { describe, expect, it } from 'vitest';
import { SPEC_METRIC_RE, extractSpecTokens } from './spec-metrics';

describe('spec-metrics leaf utilities', () => {
  it('extracts and normalizes bilingual technical metrics consistently', () => {
    const tokens = extractSpecTokens(
      'Idle draw is 14 W and 28 dB at 1m, compared to 28dB earlier. 支持 4 盘位、100% 实测与 ISO 9001。',
    );
    expect(tokens).toEqual(['14w', '28db', '4盘位', '100%', 'iso9001']);
    expect(new RegExp(SPEC_METRIC_RE.source, SPEC_METRIC_RE.flags).test('LiFePO4 512Wh')).toBe(
      true,
    );
  });

  it('returns empty array for blank inputs', () => {
    expect(extractSpecTokens('')).toEqual([]);
  });
});
