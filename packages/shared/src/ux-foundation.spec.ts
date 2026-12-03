import { describe, expect, it } from 'vitest';
import * as rootBarrel from './index';
import {
  UX_GLOSSARY_TOOLTIPS,
  UX_TERMS,
  VISIBILITY_TASK_STATUS_LABELS,
  containsRawCuid,
  dedupeRechargeNotice,
  formatCollectorDisplayLabel,
  formatJudgeModelDisplayLabel,
  formatShanghaiDate,
  formatShanghaiDateTime,
  formatShortDisplayId,
  isOpaqueEntityId,
  replaceUxJargon,
  sanitizeEntityTitleSegment,
  type UxGlossaryKey,
} from './ux-foundation';

describe('ux-foundation', () => {
  it('formats UTC timestamps deterministically in Asia/Shanghai (UTC+8)', () => {
    // 2026-11-18T05:00:00.000Z -> 2026-11-18 13:00 in UTC+8
    expect(formatShanghaiDateTime('2026-11-18T05:00:00.000Z')).toBe('2026-11-18 13:00');
    expect(formatShanghaiDateTime('2026-11-18T05:00:09.000Z', { seconds: true })).toBe(
      '2026-11-18 13:00:09',
    );
    // Cross-midnight boundary: 2026-11-17T18:30:00.000Z -> 2026-11-18 02:30 in UTC+8
    expect(formatShanghaiDateTime('2026-11-17T18:30:00.000Z')).toBe('2026-11-18 02:30');
    expect(formatShanghaiDate('2026-11-17T18:30:00.000Z')).toBe('2026-11-18');
    expect(formatShanghaiDate('2026-11-17')).toBe('2026-11-17');
  });

  it('returns fallback on null, empty, or invalid timestamps', () => {
    expect(formatShanghaiDateTime(null)).toBe('—');
    expect(formatShanghaiDateTime('')).toBe('—');
    expect(formatShanghaiDateTime('not-a-date', { fallback: '-' })).toBe('-');
    expect(formatShanghaiDate(undefined)).toBe('—');
  });

  it('detects CUIDs and UUIDs while preserving short human or test slugs', () => {
    expect(isOpaqueEntityId('cm1234567890abcdefghijklm')).toBe(true);
    expect(isOpaqueEntityId('c'.repeat(25))).toBe(true);
    expect(isOpaqueEntityId('550e8400-e29b-41d4-a716-446655440000')).toBe(true);

    expect(isOpaqueEntityId('demo')).toBe(false);
    expect(isOpaqueEntityId('kw_1')).toBe(false);
    expect(isOpaqueEntityId('c1')).toBe(false);
    expect(isOpaqueEntityId('vprof_1')).toBe(false);
    expect(isOpaqueEntityId('pic_1')).toBe(false);
    expect(isOpaqueEntityId('ARZOPA便携屏')).toBe(false);

    expect(sanitizeEntityTitleSegment('cm1234567890abcdefghijklm', '按分类筛选')).toBe(
      '按分类筛选',
    );
    expect(sanitizeEntityTitleSegment('demo', '按主词筛选')).toBe('demo');
    expect(containsRawCuid('文章列表 · cm1234567890abcdefghijklm')).toBe(true);
    expect(containsRawCuid('文章列表 · 按分类筛选')).toBe(false);
    expect(formatShortDisplayId('cm1234567890abcdefghijklm', '图片')).toBe('图片 #HIJKLM');
    expect(formatShortDisplayId('tenant-a', '')).toBe('tenant-a');
  });

  it('provides domain-accurate visibility status labels and masks debug provider identifiers', () => {
    expect(VISIBILITY_TASK_STATUS_LABELS.RUNNING).toBe('监测中');
    expect(VISIBILITY_TASK_STATUS_LABELS.COMPLETED).toBe('监测完成');
    expect(VISIBILITY_TASK_STATUS_LABELS.FAILED).toBe('监测失败');

    expect(formatCollectorDisplayLabel('fake')).toBe('模拟演示采集');
    expect(formatCollectorDisplayLabel('mock-collector')).toBe('模拟演示采集');
    expect(formatCollectorDisplayLabel('llm_api')).toBe('大模型直连采集');
    expect(formatCollectorDisplayLabel('remote_scraper')).toBe('联网搜索采集');
    expect(formatCollectorDisplayLabel('live')).toBe('实时引擎采集');

    expect(formatJudgeModelDisplayLabel('deterministic-fallback')).toBe('规则语义判别');
    expect(formatJudgeModelDisplayLabel('deepseek-flash:deterministic-fallback')).toBe(
      '规则语义判别',
    );
    expect(formatJudgeModelDisplayLabel('deterministic-skip')).toBe('规则语义判别');
    expect(formatJudgeModelDisplayLabel('deterministic-domain')).toBe('规则语义判别');
    expect(formatJudgeModelDisplayLabel('fake-cheap')).toBe('规则语义判别');
    expect(formatJudgeModelDisplayLabel('judge-mock')).toBe('规则语义判别');
    expect(formatJudgeModelDisplayLabel('deepseek-chat')).toBe('deepseek-chat');
  });

  it('deduplicates recharge notices and sanitizes internal R&D jargon', () => {
    expect(dedupeRechargeNotice('如需充值余额，请联系客服人工办理（充值请联系客服）')).toBe(
      '如需充值余额，请联系客服人工办理',
    );
    expect(replaceUxJargon('影子计费期间消耗仅记录原价核算流水')).toContain(UX_TERMS.billingShadow);
    expect(replaceUxJargon('支持零拷贝转存至图库')).toBe('支持一键转存至图库');
    expect(replaceUxJargon('对照组 DiD 净增益 +12.5pp')).toBe('真实提升 +12.5pp');
    expect(replaceUxJargon('Wilson 95% 置信区间与 Wilson 95% CI')).toBe('可信区间与 可信区间');
    expect(replaceUxJargon('差一步被引用（Near-Miss）与 Near-Miss 机会')).toBe(
      '候补机会与 候补机会 机会',
    );
    expect(replaceUxJargon('搜索拆解词（Query Fan-Out）')).toBe('追问词');
    expect(replaceUxJargon('FTC 客观轨与发布前硬校验（Preflight）')).toBe('海外合规与发布校验');
    expect(replaceUxJargon('L1 官方 API / L2 Chrome 扩展 / L3 社区辅发')).toBe(
      '官网直发 / 插件辅发 / 社区辅发',
    );
    expect(replaceUxJargon('媒体 Fact Sheet · Brand-Wide · 白标机构名称')).toBe(
      '媒体 事实清单 · 品牌通用 · 报告署名',
    );
    expect(replaceUxJargon('整单预冻 10 点，失败退还预扣并解冻')).toBe(
      '冻结 10 点，失败退回并退回',
    );
    expect(replaceUxJargon('开启 T+7/14/30 定时复测')).toBe('开启 定时复测');
  });

  it('exposes plain-language terminology glossary & tooltips re-exported from root barrel without jargon (#463)', () => {
    const expectedTerms: Record<UxGlossaryKey, string> = {
      fanOutCoverage: 'AI 追问覆盖度',
      channelModeL1: '一键直发自有站',
      channelModeL3Community: '社区合规辅发',
      channelModeL3Pr: '外部媒体 / KOL 供稿',
      crawlSchemaProbe: 'AI 抓取与结构化体检',
      highConfidenceSampling: '3 次采样（结果更稳）',
      netLift: '真实提升',
      confidenceInterval: '可信区间',
      nearMissOpportunity: '候补机会',
      queryFanOut: '追问词',
      globalCompliance: '海外合规',
      publishCheck: '发布校验',
      publishModeDirect: '官网直发',
      publishModeExtension: '插件辅发',
      publishModeCommunity: '社区辅发',
      factSheet: '事实清单',
      brandGeneral: '品牌通用',
      reportAttribution: '报告署名',
      fullTextFactInject: '全文直用',
      scheduledRetest: '定时复测',
      aiMentions: 'AI 提及',
      lowSampleTag: '样本少',
    };

    const bannedTerms = [
      '影子计费',
      '零拷贝',
      '检索适配器',
      '复刻落库状态',
      '已落库查看',
      '切分向量索引',
      '整段注入',
      '切片向量化',
      '含手工槽位·不入随机池',
      '模型收录计数留到后续模块',
      'DiD',
      'Wilson',
      'Near-Miss',
      'Query Fan-Out',
      'FTC 客观轨',
      'Preflight',
      'Fact Sheet',
      'Brand-Wide',
      '白标',
      '预冻',
      '退还预扣',
      'AUTO_GAP',
    ];

    expect(Object.keys(UX_GLOSSARY_TOOLTIPS).sort()).toEqual(Object.keys(expectedTerms).sort());
    expect(rootBarrel.UX_TERMS).toBe(UX_TERMS);
    expect(rootBarrel.UX_GLOSSARY_TOOLTIPS).toBe(UX_GLOSSARY_TOOLTIPS);
    expect(rootBarrel.UX_LOW_SAMPLE_THRESHOLD).toBe(10);

    for (const [key, label] of Object.entries(expectedTerms) as Array<[UxGlossaryKey, string]>) {
      expect(UX_TERMS[key]).toBe(label);
      expect(replaceUxJargon(label)).toBe(label);

      const tooltip = UX_GLOSSARY_TOOLTIPS[key];
      expect(tooltip.trim().length).toBeGreaterThanOrEqual(12);
      expect(/[\u4e00-\u9fff]/.test(tooltip)).toBe(true);
      expect(replaceUxJargon(tooltip)).toBe(tooltip);

      for (const banned of bannedTerms) {
        expect(label).not.toContain(banned);
        expect(tooltip).not.toContain(banned);
      }
    }
  });
});
