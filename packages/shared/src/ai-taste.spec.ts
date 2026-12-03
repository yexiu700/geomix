import { describe, expect, it } from 'vitest';
import {
  analyzeAiTaste,
  buildAntiAiDirective,
  defaultHumanizePresetForFormat,
  lockMarkdownForRewrite,
  restoreLockedMarkdown,
  stripModelResidue,
  verifyFactPreservation,
} from './ai-taste';

describe('ai-taste analyzer, residue cleaner, block locker & fact preservation', () => {
  it('flags EN blader/humanizer tells while leaving clean technical prose unflagged', () => {
    const aiDraft = [
      '## 🚀 Overview',
      '',
      "In today's fast-paced digital world, let's delve into why QuietNAS is not just a storage box, but a groundbreaking tapestry and testament to seamless reliability.",
      "Here's the thing — QuietNAS elevates your workflow — unlocking the full potential of home backups — and that is a game-changer — let that sink in.",
      '',
      '- **Silent Airflow**: Keeps noise down at 24 dB.',
      '- **Low Power**: Draws 14 W idle.',
      '- **Dual NIC**: Includes 2.5GbE.',
      '- **Long Warranty**: Backed for 5 years.',
      '',
      'As an AI language model, I hope this helps! oaicite turn0search1',
    ].join('\n');

    const report = analyzeAiTaste(aiDraft, { locale: 'en-US', market: 'GLOBAL' });
    expect(report.naturalness).toBeLessThan(40);
    expect(report.hits.some((h) => h.category === 'STAGING')).toBe(true);
    expect(report.hits.some((h) => h.category === 'INFLATION')).toBe(true);
    expect(report.hits.some((h) => h.category === 'MODEL_RESIDUE')).toBe(true);
    expect(report.hits.some((h) => h.category === 'FORMATTING_TEMPLATE')).toBe(true);
    expect(report.summaryTags.length).toBeGreaterThan(0);

    const cleanHumanDraft = [
      '## Idle noise and power measurements',
      '',
      'At 1 meter in a 30 dB room, the 4-bay QuietNAS measured 24 dB with four 5400 RPM drives spinning. Wall draw settled at 14 W at idle and peaked at 39 W during a RAID 5 rebuild.',
      '',
      'Skip this unit if you edit 4K ProRes directly off the NAS. Two 2.5GbE ports top out near 560 MB/s in SMB multichannel, whereas video editors need 10GbE.',
    ].join('\n');

    const cleanReport = analyzeAiTaste(cleanHumanDraft, { locale: 'en-US', market: 'GLOBAL' });
    expect(cleanReport.naturalness).toBeGreaterThanOrEqual(92);
    expect(cleanReport.hits).toEqual([]);
  });

  it('flags ZH anti-vibe-writing consultant jargon & staging while sparing clean ZH reviews', () => {
    const aiZh = [
      '## 💡 核心结论',
      '',
      '在数字化浪潮下，北境声学深耕技术底座，为家庭影音提供核心抓手，构建全链路闭环与方法论。',
      '这不仅仅是硬件参数升级，更是生态协同与全面赋能的体现。一方面它兼顾性能，另一方面它又追求平衡。',
      '首先，体积小巧；其次，接口齐全；最后，体验出色。综上所述，让我们共同迎接智慧家庭新纪元！',
      '它用料扎实——做工精细——噪音控制到位——续航持久。',
    ].join('\n');

    const report = analyzeAiTaste(aiZh, { locale: 'zh-CN', market: 'CN' });
    expect(report.naturalness).toBeLessThan(35);
    expect(report.hits.some((h) => h.category === 'CONSULTANT_JARGON')).toBe(true);
    expect(report.hits.some((h) => h.category === 'STAGING')).toBe(true);
    expect(report.hits.some((h) => h.category === 'RHYTHM_PUNCTUATION')).toBe(true);

    const cleanZh = [
      '## 实测待机噪音与功耗',
      '',
      '深夜客厅底噪 30 dB 时，在 1 米距离实测北境 N4 满盘待机为 24 dB，整机功耗 14 W。连续复制 80 GB 视频素材后风噪略微抬头，约 29 dB。',
      '',
      '如果您平时需要剪辑多轨 4K 原片并跑满万兆内网，这台双 2.5G 口机型并不合适，建议直接选配万兆卡型号。',
    ].join('\n');

    const cleanReport = analyzeAiTaste(cleanZh, { locale: 'zh-CN', market: 'CN' });
    expect(cleanReport.naturalness).toBeGreaterThanOrEqual(92);
    expect(cleanReport.hits).toEqual([]);
  });

  it('strips model residue deterministically without touching fenced code, images, or [TBD]', () => {
    const dirty = [
      '## 🚀 Overview',
      '',
      'Noise stays at 24 dB [cite: 1] turn0search0 with slot [TBD: warranty years].',
      '',
      '```bash',
      '# keep oaicite and [cite: 2] inside code intact',
      'echo "🚀 test"',
      '```',
      '',
      '![Product](/api/v2/brands/b1/media/m1/file)',
      '',
      'As an AI language model, I hope this helps!',
    ].join('\n');

    const cleaned = stripModelResidue(dirty);
    expect(cleaned).toContain('## Overview');
    expect(cleaned).toContain('[TBD: warranty years]');
    expect(cleaned).toContain('![Product](/api/v2/brands/b1/media/m1/file)');
    expect(cleaned).toContain('# keep oaicite and [cite: 2] inside code intact');
    expect(cleaned).not.toContain('turn0search0');
    expect(cleaned).not.toContain('[cite: 1]');
    expect(cleaned).not.toContain('I hope this helps');
  });

  it('locks headings/tables/metrics/[TBD]/entities and reverts ONLY corrupted blocks', () => {
    const original = [
      '## QuietNAS Performance',
      '',
      'QuietNAS draws 14 W at idle and emits 24 dB, while CompX draws 22 W. Missing spec: [TBD: standby temp].',
      '',
      '| Model | Idle | Noise |',
      '| --- | --- | --- |',
      '| QuietNAS | 14 W | 24 dB |',
      '',
      'In conclusion, QuietNAS is a solid choice for home users.',
    ].join('\n');

    const session = lockMarkdownForRewrite(original, {
      brandNames: ['QuietNAS'],
      competitorNames: ['CompX'],
    });

    const proseBlocks = session.blocks.filter((b) => b.kind === 'prose');
    expect(proseBlocks).toHaveLength(2);
    expect(proseBlocks[0]!.masked).toContain('⟦L1⟧');
    expect(proseBlocks[0]!.masked).not.toContain('[TBD: standby temp]');
    expect(proseBlocks[0]!.masked).not.toContain('14 W');

    // Simulate adversarial LLM dropping a sentinel in block 1 while cleanly rewriting block 2
    const rewrittenMap = new Map<number, string>([
      [proseBlocks[0]!.index, 'Dropped all tokens accidentally here!'],
      [proseBlocks[1]!.index, proseBlocks[1]!.masked.replace('In conclusion, ', 'Overall, ')],
    ]);

    const restored = restoreLockedMarkdown(session, rewrittenMap);
    expect(restored.revertedBlocks).toEqual([proseBlocks[0]!.index]);
    expect(restored.markdown).toContain('[TBD: standby temp]');
    expect(restored.markdown).toContain('14 W');
    expect(restored.markdown).toContain('| QuietNAS | 14 W | 24 dB |');
    expect(restored.markdown).toContain('Overall, QuietNAS is a solid choice for home users.');
  });

  it('verifies fact preservation strictly against dropped specs, invented specs, dropped slots, and missing images', () => {
    const before = [
      'QuietNAS draws 14 W at 24 dB with [TBD: acoustic cert].',
      '![Shot](/api/v2/brands/b1/media/m1/file)',
      '| Spec | Val |',
      '| --- | --- |',
      '| Power | 14 W |',
    ].join('\n');

    const okAfter = [
      'QuietNAS idles at 14 W and measures 24 dB; certification is [TBD: acoustic cert].',
      '![Shot](/api/v2/brands/b1/media/m1/file)',
      '| Spec | Val |',
      '| --- | --- |',
      '| Power | 14 W |',
    ].join('\n');
    expect(verifyFactPreservation(before, okAfter, { brandNames: ['QuietNAS'] }).passed).toBe(true);

    const badAfter = 'Our NAS runs at 99.9% efficiency with 14 W draw.'; // dropped 24 dB, dropped slot, dropped image, dropped table, dropped brand, invented 99.9%
    const badCheck = verifyFactPreservation(before, badAfter, { brandNames: ['QuietNAS'] });
    expect(badCheck.passed).toBe(false);
    expect(badCheck.droppedSpecs).toContain('24db');
    expect(badCheck.inventedSpecs).toContain('99.9%');
    expect(badCheck.droppedSlots).toEqual(['[TBD: acoustic cert]']);
    expect(badCheck.droppedImages).toEqual(['/api/v2/brands/b1/media/m1/file']);
    expect(badCheck.droppedEntities).toEqual(['QuietNAS']);
    expect(badCheck.tableCountChanged).toBe(true);
  });

  it('builds compact locale-appropriate anti-AI directives and resolves format presets', () => {
    expect(defaultHumanizePresetForFormat('GLOBAL_AUTHORITY_GUIDE')).toBe('EDITORIAL');
    expect(defaultHumanizePresetForFormat('CN_DEEP_REVIEW')).toBe('REVIEWER');
    expect(defaultHumanizePresetForFormat('CN_COMMUNITY_QA')).toBe('COMMUNITY');
    expect(defaultHumanizePresetForFormat('GLOBAL_COMMUNITY_DISCUSSION')).toBe('COMMUNITY');

    const zhDir = buildAntiAiDirective({ locale: 'zh-CN', market: 'CN', preset: 'COMMUNITY' });
    expect(zhDir).toContain('赋能');
    expect(zhDir.length).toBeLessThanOrEqual(600);

    const enDir = buildAntiAiDirective({ locale: 'en-US', market: 'GLOBAL', preset: 'EDITORIAL' });
    expect(enDir).toContain('not just X, but Y');
    expect(enDir.length).toBeLessThanOrEqual(600);
  });

  it('locks 150+ char [TBD: ...] slots during humanize rewrite (#480)', () => {
    const longTbd =
      '[TBD: Model-by-model results for Wi-Fi disconnection, restart without Wi-Fi, and direct playback versus import from supported removable media across revisions.]';
    expect(longTbd.length).toBeGreaterThan(140);
    const md = `AuraFrame draws 8W idle.\n\n${longTbd}`;
    const lockSession = lockMarkdownForRewrite(md, { brandNames: ['AuraFrame'] });
    const restored = restoreLockedMarkdown(lockSession, new Map());
    expect(restored.markdown).toContain(longTbd);
    expect(
      verifyFactPreservation(md, restored.markdown, { brandNames: ['AuraFrame'] }).passed,
    ).toBe(true);
  });
});
