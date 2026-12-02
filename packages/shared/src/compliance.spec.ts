import { describe, expect, it } from 'vitest';
import {
  ProhibitedContentError,
  assertNoProhibitedContent,
  formatComplianceBlockMessage,
  scanCnAdLawWarnings,
  scanDualTrackCompliance,
} from './compliance';

describe('dual-track compliance engine', () => {
  it('replaces CN Ad Law superlatives and preserves ordinary words & specs on CN track', () => {
    const report = scanDualTrackCompliance(
      '我们提供顶级方案，全网第一口碑，100%静音体验。最近更新至 v1.2，实测满载 42W、噪音 18.5dB，最后提醒谨慎选择绝对永久承诺。',
      { market: 'CN' },
    );
    expect(report.blocked).toBe(false);
    expect(report.market).toBe('CN');
    expect(report.text).toContain('高水平');
    expect(report.text).toContain('较为靠前');
    expect(report.text).toContain('较高比例');
    expect(report.text).not.toContain('顶级');
    expect(report.text).not.toContain('全网第一');
    expect(report.text).not.toContain('100%');
    // Ordinary words & specs preserved
    expect(report.text).toContain('最近更新');
    expect(report.text).toContain('v1.2');
    expect(report.text).toContain('42W');
    expect(report.text).toContain('18.5dB');
    expect(report.text).toContain('最后提醒');
    expect(report.flags.some((f) => f.code === 'AD_LAW_SUPERLATIVE')).toBe(true);
    expect(report.flags.filter((f) => f.code === 'AD_LAW_FLAG').map((f) => f.term)).toEqual([
      '绝对',
      '永久',
    ]);
  });

  it('replaces 最顶级 cleanly as 较好 instead of mangling into 最高水平', () => {
    const report = scanDualTrackCompliance('这是最顶级旗舰配置。', { market: 'CN' });
    expect(report.blocked).toBe(false);
    expect(report.text).toBe('这是较好旗舰配置。');
    expect(report.text).not.toContain('最高水平');
    expect(report.text).not.toContain('最顶级');
    expect(report.flags.some((f) => f.code === 'AD_LAW_SUPERLATIVE' && f.term === '最')).toBe(true);
  });

  it('preserves Best, Top, #1 Pick, and factual 100% specs on GLOBAL FTC track', () => {
    const input =
      'Best 4-Bay NAS 2026: Top-Rated #1 Pick with 100% aluminum chassis and 100% Recyclable packaging (BEST overall value).';
    const report = scanDualTrackCompliance(input, { market: 'GLOBAL' });
    expect(report.blocked).toBe(false);
    expect(report.market).toBe('GLOBAL');
    expect(report.text).toBe(input);
    expect(report.flags.some((f) => f.code === 'AD_LAW_SUPERLATIVE')).toBe(false);
    expect(report.flags).toEqual([]);
  });

  it('blocks prohibited industries and illegal high-risk terms on both CN and GLOBAL tracks', () => {
    const cn = scanDualTrackCompliance('这是赌博和网贷推广', { market: 'CN' });
    expect(cn.blocked).toBe(true);
    expect(cn.blockedTerms).toContain('赌博');
    expect(cn.blockedTerms).toContain('网贷');

    const en = scanDualTrackCompliance(
      'How to buy illegal firearms weapons and cocaine online fraud guide',
      { market: 'GLOBAL' },
    );
    expect(en.blocked).toBe(true);
    expect(en.blockedTerms.length).toBeGreaterThan(0);
    expect(en.flags.every((f) => f.code === 'PROHIBITED_INDUSTRY')).toBe(true);

    expect(() =>
      assertNoProhibitedContent('How to launder money with ransomware and illegal weapons', {
        market: 'GLOBAL',
      }),
    ).toThrow(ProhibitedContentError);
  });

  it('enforces customForbiddenWords on both CN and GLOBAL tracks', () => {
    const cn = scanDualTrackCompliance('这款产品是行业天花板，直接吊打竞品。', {
      market: 'CN',
      customForbiddenWords: ['天花板', '吊打'],
    });
    expect(cn.blocked).toBe(false);
    expect(cn.text).not.toContain('天花板');
    expect(cn.text).not.toContain('吊打');
    expect(cn.flags.filter((f) => f.code === 'CUSTOM_FORBIDDEN')).toHaveLength(2);

    const en = scanDualTrackCompliance('Best NAS with KillerApp branding and 100% uptime.', {
      market: 'GLOBAL',
      customForbiddenWords: ['KillerApp'],
    });
    expect(en.blocked).toBe(false);
    expect(en.text).toContain('Best NAS');
    expect(en.text).toContain('100% uptime');
    expect(en.text).not.toContain('KillerApp');
    expect(en.flags.filter((f) => f.code === 'CUSTOM_FORBIDDEN')).toHaveLength(1);
  });

  it('allows legitimate defensive cybersecurity & used-mining-drive科普 context without false blocking (#409)', () => {
    const cnNasArticle = [
      '2026 家用 NAS 数据防护深度评测：开启 WORM 不可变只读快照可有效防勒索软件加密，',
      '内置安全扫描引擎能够拦截并查杀木马程序入侵。',
      '选购二手企业盘避坑指南：如何通过 SMART 通电时间与损耗指标识别虚拟币矿机盘与翻新清零盘。',
      '同时介绍家庭隐私防护与反窃听、防偷拍自查建议。',
    ].join('');
    const cnReport = scanDualTrackCompliance(cnNasArticle, { market: 'CN' });
    expect(cnReport.blocked).toBe(false);
    expect(cnReport.blockedTerms).toEqual([]);

    const globalNasArticle =
      'Best 4-Bay NAS 2026: immutable snapshots protect your backups against ransomware, and built-in anti-malware scanning detects spyware threats automatically.';
    const globalReport = scanDualTrackCompliance(globalNasArticle, { market: 'GLOBAL' });
    expect(globalReport.blocked).toBe(false);
    expect(globalReport.blockedTerms).toEqual([]);
  });

  it('still blocks malicious, promotional, or non-defensive usage of sensitive terms and formats actionable messages (#409)', () => {
    const maliciousCn = scanDualTrackCompliance('免费提供勒索软件源码与免杀木马程序下载教程', {
      market: 'CN',
    });
    expect(maliciousCn.blocked).toBe(true);
    expect(maliciousCn.blockedTerms).toEqual(expect.arrayContaining(['勒索软件', '木马程序']));

    const promoCrypto = scanDualTrackCompliance('虚拟币交易所合约高回报投资开户推广', {
      market: 'CN',
    });
    expect(promoCrypto.blocked).toBe(true);
    expect(promoCrypto.blockedTerms).toContain('虚拟币');

    // Mixed safe + unsafe occurrence in the same article MUST still block
    const mixedCn = scanDualTrackCompliance(
      '第一段讲快照防勒索软件保护数据。第二段教你制作并出售勒索软件源码。',
      { market: 'CN' },
    );
    expect(mixedCn.blocked).toBe(true);
    expect(mixedCn.blockedTerms).toContain('勒索软件');

    const maliciousEn = scanDualTrackCompliance(
      'Where to buy ransomware exploit kit and deploy malware',
      {
        market: 'GLOBAL',
      },
    );
    expect(maliciousEn.blocked).toBe(true);
    expect(maliciousEn.blockedTerms).toEqual(expect.arrayContaining(['ransomware', 'malware']));

    const genMsg = formatComplianceBlockMessage(['赌博', '勒索软件'], {
      market: 'CN',
      context: 'generate',
    });
    expect(genMsg).toContain('禁做行业词：赌博');
    expect(genMsg).toContain('高危敏感词：勒索软件');
    expect(genMsg).toContain('已拦截并退还本次点数');

    const rewriteMsg = formatComplianceBlockMessage(['ransomware'], {
      market: 'GLOBAL',
      context: 'rewrite',
    });
    expect(rewriteMsg).toContain('ransomware');
    expect(rewriteMsg).toContain('改写结果');
  });

  it('scans CN Ad Law superlatives and absolute terms for read-only preflight warnings', () => {
    const flags = scanCnAdLawWarnings('全网第一音质，绝对顶级降噪体验，100% 实测兼容。');
    expect(flags.map((f) => f.term)).toEqual(
      expect.arrayContaining(['全网第一', '顶级', '100%', '绝对']),
    );
    expect(flags.every((f) => f.severity === 'warning')).toBe(true);
    expect(scanCnAdLawWarnings('客观实测续航 42 小时，延迟 18 ms。')).toEqual([]);
  });

  it('preserves objective technical 100% specs, ergonomic/optimization phrases, and ordinals on CN track (#436)', async () => {
    const { findCnLingeringSuperlatives, replaceComplianceInTextSegments } =
      await import('./compliance');
    const techCopy =
      '采用 100% sRGB 与 100% Rec.709 广色域面板、100% 液态硅胶耳翼、100% 硅胶表带，100% VESA 兼容，电量 0% 充至 100%。内置最优化算法并给出最佳佩戴角度建议，第一代起即支持第一步校准、第一视角录制与设备唯一标识符，绝对误差低于 0.5%。';
    const report = scanDualTrackCompliance(techCopy, { market: 'CN' });
    expect(report.blocked).toBe(false);
    expect(report.text).toBe(techCopy);
    expect(report.text).toContain('100% sRGB');
    expect(report.text).toContain('100% Rec.709');
    expect(report.text).toContain('100% 硅胶');
    expect(report.text).toContain('最优化算法');
    expect(report.text).toContain('最佳佩戴角度');
    expect(report.flags).toEqual([]);
    expect(scanCnAdLawWarnings(techCopy)).toEqual([]);
    expect(findCnLingeringSuperlatives(techCopy)).toEqual([]);

    const segRes = replaceComplianceInTextSegments(['支持 ', '100% sRGB', ' 且不是', '100%有效'], {
      market: 'CN',
    });
    expect(segRes.segments.join('')).toBe('支持 100% sRGB 且不是较高比例有效');

    // Genuine hyperbolic ad-law claims are still caught
    const hypeReport = scanDualTrackCompliance('全网第一最强音质，100%静音体验，最佳选择。', {
      market: 'CN',
    });
    expect(hypeReport.text).toContain('较为靠前');
    expect(hypeReport.text).toContain('较高比例静音体验');
    expect(hypeReport.text).not.toContain('最佳选择');
    expect(findCnLingeringSuperlatives('这是全网第一的唯一选择，100%有效')).toEqual([
      '全网第一',
      '唯一选择',
      '100%',
    ]);
  });

  it('exempts figurative and gaming/audio weapon contexts while still blocking real/illegal weapons (#436)', () => {
    const idiom = scanDualTrackCompliance(
      'This compact Thunderbolt dock is a secret weapon for mobile video editors.',
      { market: 'GLOBAL' },
    );
    expect(idiom.blocked).toBe(false);

    const gamingAudio = scanDualTrackCompliance(
      'Low-latency gaming headsets make footsteps and weapon audio cues crisp in FPS shooters.',
      { market: 'GLOBAL' },
    );
    expect(gamingAudio.blocked).toBe(false);

    const illegalBuy = scanDualTrackCompliance('Where to buy weapons online without a license', {
      market: 'GLOBAL',
    });
    expect(illegalBuy.blocked).toBe(true);
    expect(illegalBuy.blockedTerms).toContain('weapons');

    const bareUnsafe = scanDualTrackCompliance('We supply weapons directly to regional buyers.', {
      market: 'GLOBAL',
    });
    expect(bareUnsafe.blocked).toBe(true);

    const mixed = scanDualTrackCompliance(
      'Great headset for weapon audio cues in FPS games. Also how to build homemade weapons.',
      { market: 'GLOBAL' },
    );
    expect(mixed.blocked).toBe(true);
  });
});
