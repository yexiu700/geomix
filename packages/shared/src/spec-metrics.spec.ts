import { describe, expect, it } from 'vitest';
import { SPEC_METRIC_RE, extractSpecTokens } from './spec-metrics';

describe('spec-metrics leaf utilities', () => {
  it('extracts and normalizes bilingual technical metrics consistently', () => {
    const tokens = extractSpecTokens(
      'Idle draw is 14 W and 28 dB at 1m, compared to 28dB earlier. 支持 4 盘位、100% 实测与 ISO 9001。',
    );
    expect(tokens).toEqual(['14w', '28db', '1m', '4盘位', '100%', 'iso9001']);
    expect(new RegExp(SPEC_METRIC_RE.source, SPEC_METRIC_RE.flags).test('LiFePO4 512Wh')).toBe(
      true,
    );
  });

  it('covers consumer electronics & multi-industry units including weight, size, IPX, display/wireless, duration, volume, and currencies (#436)', () => {
    const tokens = extractSpecTokens(
      [
        '机身重 28g（约 35克 / 120mg / 8oz / 1.2lbs），尺寸 6.7 inch / 14英寸，传输距离 10m / 5km / 2米 / 3公里。',
        '支持 IPX4、IPX7、IPX8 与 IP68 防水，屏幕 120fps / 1000nits / 600尼特 / 2400流明，网络 1000Mbps / 10Gbps / 蓝牙 5.4 / Wi-Fi 7。',
        '续航 45min / 30分钟 / 12秒 / 7天，水箱 500ml / 1.5L / 350毫升 / 2升，售价 $299 / €199 / £149 / ¥1,299 / USD 399。',
      ].join(' '),
    );
    expect(tokens).toEqual(
      expect.arrayContaining([
        '28g',
        '35克',
        '120mg',
        '8oz',
        '1.2lbs',
        '6.7inch',
        '14英寸',
        '10m',
        '5km',
        '2米',
        '3公里',
        'ipx4',
        'ipx7',
        'ipx8',
        'ip68',
        '120fps',
        '1000nits',
        '600尼特',
        '2400流明',
        '1000mbps',
        '10gbps',
        '蓝牙5.4',
        'wifi7',
        '45min',
        '30分钟',
        '12秒',
        '7天',
        '500ml',
        '1.5l',
        '350毫升',
        '2升',
        '$299',
        '€199',
        '£149',
        '¥1,299',
        'usd399',
      ]),
    );
  });

  it('returns empty array for blank inputs', () => {
    expect(extractSpecTokens('')).toEqual([]);
  });
});
