import { describe, expect, it } from 'vitest';
import {
  GEO_RECIPES,
  GEO_TARGET_FORMATS,
  cleanTitleText,
  defaultTargetFormatForMarket,
  geoArticleStreamSchema,
  geoBatchCreateSchema,
  geoRewriteSectionSchema,
  markdownToSanitizedHtml,
  postProcessArticleMarkdown,
  promptPreferenceSchema,
  stripHtmlToText,
  targetFormatsForMarket,
} from './geo-studio';

describe('geo-studio v2 contracts and extracted markdown helpers', () => {
  it('maps market target formats and validates stream/batch/rewrite/preference schemas', () => {
    expect(GEO_RECIPES).toEqual([
      'AUTHORITY_GUIDE',
      'COMPARISON_MATRIX',
      'OBJECTION_FAQ',
      'CITATION_COUNTER',
    ]);
    expect(GEO_TARGET_FORMATS).toHaveLength(4);
    expect(targetFormatsForMarket('CN')).toEqual(['CN_DEEP_REVIEW', 'CN_COMMUNITY_QA']);
    expect(targetFormatsForMarket('GLOBAL')).toEqual([
      'GLOBAL_AUTHORITY_GUIDE',
      'GLOBAL_COMMUNITY_DISCUSSION',
    ]);
    expect(defaultTargetFormatForMarket('CN')).toBe('CN_DEEP_REVIEW');
    expect(defaultTargetFormatForMarket('GLOBAL')).toBe('GLOBAL_AUTHORITY_GUIDE');

    expect(
      geoArticleStreamSchema.safeParse({
        market: 'CN',
        recipe: 'AUTHORITY_GUIDE',
        targetFormat: 'CN_DEEP_REVIEW',
        targetPrompt: '四盘位家用 NAS 怎么选',
      }).success,
    ).toBe(true);
    expect(
      geoArticleStreamSchema.safeParse({
        market: 'CN',
        recipe: 'AUTHORITY_GUIDE',
        targetFormat: 'GLOBAL_AUTHORITY_GUIDE',
        targetPrompt: '四盘位家用 NAS 怎么选',
      }).success,
    ).toBe(false);
    expect(
      geoArticleStreamSchema.safeParse({
        market: 'GLOBAL',
        recipe: 'AUTHORITY_GUIDE',
        targetFormat: 'CN_COMMUNITY_QA',
        targetPrompt: 'Best 4-bay home NAS 2026',
      }).success,
    ).toBe(false);

    expect(geoBatchCreateSchema.safeParse({ market: 'CN', briefIds: ['b1'] }).success).toBe(false);
    expect(geoBatchCreateSchema.safeParse({ market: 'CN', briefIds: ['b1', 'b1'] }).success).toBe(
      false,
    );
    expect(
      geoBatchCreateSchema.safeParse({
        market: 'CN',
        briefIds: ['b1', 'b2'],
        targetFormat: 'GLOBAL_COMMUNITY_DISCUSSION',
      }).success,
    ).toBe(false);
    expect(
      geoBatchCreateSchema.safeParse({
        market: 'CN',
        briefIds: ['b1', 'b2'],
        targetFormat: 'CN_DEEP_REVIEW',
      }).success,
    ).toBe(true);

    expect(
      geoRewriteSectionSchema.safeParse({
        selectedText: '产品表现不错。',
        action: 'DE_AD',
      }).success,
    ).toBe(true);

    expect(
      promptPreferenceSchema.safeParse({
        customToneNote: '客观技术评测风格',
        customForbiddenWords: ['全网最低'],
      }).success,
    ).toBe(true);
  });

  it('cleans titles, converts markdown to sanitized HTML, and post-processes articles', () => {
    expect(cleanTitleText('# 《2026 四盘位家用 NAS 实测选购指南》', '家用 NAS 怎么选')).toBe(
      '2026 四盘位家用 NAS 实测选购指南',
    );

    const html = markdownToSanitizedHtml('## 核心参数\n\n- 噪音 **24 dB**\n- <script>x</script>');
    expect(html).toContain('<h2>核心参数</h2>');
    expect(html).toContain('<strong>24 dB</strong>');
    expect(html).not.toContain('<script>');
    expect(stripHtmlToText(html)).toContain('核心参数');

    const processed = postProcessArticleMarkdown(
      '好的，以下为您整理：\n# 重复标题\n正文内容包含联系 13800138000 和 https://evil.example',
      { question: '静音表现如何？', brand: '示例品牌' },
    );
    expect(processed.cleanedMarkdown).not.toContain('13800138000');
    expect(processed.cleanedMarkdown).not.toContain('https://evil.example');
    expect(processed.cleanedMarkdown).toContain('## 常见问题（FAQ）');
    expect(processed.charCount).toBeGreaterThan(10);
  });

  it('renders GFM tables, code blocks, safe images/links, and neutralizes XSS payloads', () => {
    const md = [
      '## 对比表',
      '',
      '| 型号 | 功耗 | 噪音 |',
      '| --- | :---: | ---: |',
      '| **DXP4800** | `14W` | 18.5dB |',
      '| CompX | 28W | <img src=x onerror=alert(1)> |',
      '',
      '![产品图](https://cdn.example.com/nas.png) ![bad](javascript:alert(1)) ![bs](/\\evil.example/p.png)',
      '[官网](https://example.com) [xss](javascript:alert(2)) [data](data:text/html,hi) [bslink](/\\evil.example)',
      '',
      '```json',
      '{"x":"<script>alert(3)</script>"}',
      '```',
    ].join('\n');

    const html = markdownToSanitizedHtml(md);
    expect(html).toContain(
      '<table><thead><tr><th>型号</th><th>功耗</th><th>噪音</th></tr></thead>',
    );
    expect(html).toContain('<td><strong>DXP4800</strong></td>');
    expect(html).toContain('<td><code>14W</code></td>');
    expect(html).toContain('<img src="https://cdn.example.com/nas.png" alt="产品图"');
    expect(html).toContain('<a href="https://example.com"');
    expect(html).toContain('<pre><code>');
    expect(html).not.toContain('javascript:');
    expect(html).not.toContain('data:text/html');
    expect(html).not.toContain('evil.example');
    expect(html).not.toContain('<script>');
    expect(html).not.toContain('<img src=x');
    expect(html).toContain('&lt;img src=x onerror=alert(1)&gt;');
    expect(html).not.toContain('bad)');

    const delHtml = markdownToSanitizedHtml(
      '![del](/api/v2/brands/b1/media/m1/file\u007ftest) [delLink](/api/\u007ftest)',
    );
    expect(delHtml).not.toContain('<img');
    expect(delHtml).not.toContain('<a ');
  });

  it('extracts and replaces missing-fact capsules and preserves GLOBAL markdown & images', async () => {
    const { extractMissingFactSlots, replaceMissingFactSlot } = await import('./geo-studio');
    const draft = '待机实测 [待补充：如待机功耗 W]，满载噪音 [待补充:如满载噪音 dB]。';
    const slots = extractMissingFactSlots(draft);
    expect(slots).toHaveLength(2);
    expect(slots[0]?.hint).toBe('如待机功耗 W');
    expect(slots[1]?.hint).toBe('如满载噪音 dB');

    const filled = replaceMissingFactSlot(draft, slots[0]!, '12.5W');
    expect(filled).toContain('待机实测 12.5W');
    expect(filled).toContain('[待补充:如满载噪音 dB]');

    const globalProcessed = postProcessArticleMarkdown(
      'Best 4-bay NAS with 100% aluminum chassis.\n\n![Photo](https://cdn.example.com/p.jpg)',
      { market: 'GLOBAL', brand: 'AstraVault', question: 'Best 4-bay NAS?' },
    );
    expect(globalProcessed.cleanedMarkdown).toContain('![Photo](https://cdn.example.com/p.jpg)');
    expect(globalProcessed.cleanedMarkdown).not.toContain('常见问题');
    expect(globalProcessed.cleanedMarkdown).toContain('Frequently Asked Questions (FAQ)');
  });

  it('parses markdown links/images in linear O(N) time without ReDoS on incomplete links or pathological brackets', () => {
    const baseUrl = 'https://example.com/guides/nas-2026-review/';
    for (const len of [25, 100, 10_000]) {
      const longUrl =
        len <= baseUrl.length
          ? baseUrl.slice(0, len)
          : `${baseUrl}${'a'.repeat(len - baseUrl.length)}`;
      const incomplete = `[Read Guide](${longUrl}`;
      const t0 = performance.now();
      const html = markdownToSanitizedHtml(incomplete);
      const elapsed = performance.now() - t0;
      expect(elapsed).toBeLessThan(100);
      expect(html).toContain('[Read Guide](');
      expect(html).not.toContain('<a ');
    }

    const pathological = '[[a]](('.repeat(15_000);
    const t1 = performance.now();
    const out = markdownToSanitizedHtml(pathological);
    const elapsedPathological = performance.now() - t1;
    expect(elapsedPathological).toBeLessThan(200);
    expect(out).not.toContain('<a ');

    const legit = markdownToSanitizedHtml(
      [
        '[wiki](https://en.wikipedia.org/wiki/NAS_(storage))',
        '[good](https://example.com/ok "Guide")',
        '[![CI](https://img.shields.io/badge.svg)](https://github.com/org/repo)',
        '[Best [2026] Guide](/guides/nas-2026)',
        '`[inline](javascript:alert(1))` **bold** *italic*',
        '[evil](javascript:alert("hi there")) ![bad](vbscript:msgbox(1))',
      ].join('\n'),
    );
    expect(legit).toContain('href="https://en.wikipedia.org/wiki/NAS_(storage)"');
    expect(legit).toContain('href="https://example.com/ok"');
    expect(legit).toContain('src="https://img.shields.io/badge.svg"');
    expect(legit).toContain('href="https://github.com/org/repo"');
    expect(legit).toContain('href="/guides/nas-2026"');
    expect(legit).toContain('<code>[inline](javascript:alert(1))</code>');
    expect(legit).toContain('<strong>bold</strong>');
    expect(legit).toContain('<em>italic</em>');
    expect(legit).not.toContain('href="javascript:');
    expect(legit).not.toContain('vbscript:');
  });

  it('normalizes bare CR line endings (CommonMark §2.2) and strips HTML tags in linear O(N) time', async () => {
    const { stripHtmlTagsLinear } = await import('./geo-studio');

    // Bare \r line endings in markdownToSanitizedHtml
    const crHtml = markdownToSanitizedHtml('```\na\n```\r<script>alert(1)</script>\n```');
    expect(crHtml).toContain('<pre><code>a</code></pre>');
    expect(crHtml).not.toContain('<script>');
    expect(crHtml).toContain('&lt;script&gt;alert(1)&lt;/script&gt;');

    const crHeading = markdownToSanitizedHtml('## Specs\r- Noise 18.5dB');
    expect(crHeading).toContain('<h2>Specs</h2>');
    expect(crHeading).toContain('<li>Noise 18.5dB</li>');

    // stripHtmlTagsLinear semantic parity & O(N) performance on 50k '<'
    expect(stripHtmlTagsLinear('a <> <b > c')).toBe('a <>  c');
    expect(stripHtmlTagsLinear('a <> <b > c', '', true)).toBe('a   c');
    expect(stripHtmlTagsLinear('a <b>c</b> d', ' ')).toBe('a  c  d');

    const lt50k = '<'.repeat(50_000);
    const t0 = performance.now();
    const text = stripHtmlToText(lt50k);
    expect(performance.now() - t0).toBeLessThan(100);
    expect(text).toBe(lt50k);
  });

  it('strips inline JSON-LD script/fenced blocks and link-wrapped [待补充：...](#faq) suffixes (#339)', async () => {
    const {
      extractMissingFactSlots,
      replaceMissingFactSlot,
      stripInlineJsonLdBlocks,
      postProcessArticleMarkdown,
    } = await import('./geo-studio');

    // 1) Raw, HTML-escaped, fenced, and truncated JSON-LD blocks are stripped cleanly
    const rawMd = [
      '## Key Findings',
      '',
      'AstraVault delivers 14W idle power and 18.5dB acoustic noise.',
      '',
      '<script type="application/ld+json">',
      '{"@context":"https://schema.org","@type":"Article","headline":"Test"}',
      '</script>',
      '',
      '&lt;script type="application/ld+json"&gt;{"@context":"https://schema.org"}&lt;/script&gt;',
      '',
      '```json',
      '{"normalCodeExample": true}',
      '```',
      '',
      '## Structured Data (JSON-LD)',
      '',
      '```json-ld',
      '{"@context":"https://schema.org","@type":"FAQPage"}',
      '```',
      '',
      '```json',
      '{"@context":"https://schema.org","@type":"Product","name":"AstraVault"}',
      '```',
      '',
      '<script type="application/ld+json">{"@context":"https://schema.org","truncated":',
    ].join('\n');

    const stripped = stripInlineJsonLdBlocks(rawMd);
    expect(stripped).not.toContain('application/ld+json');
    expect(stripped).not.toContain('schema.org');
    expect(stripped).not.toContain('Structured Data (JSON-LD)');
    expect(stripped).toContain('{"normalCodeExample": true}');
    expect(stripped).toContain('AstraVault delivers 14W idle power');

    const processed = postProcessArticleMarkdown(rawMd, {
      market: 'GLOBAL',
      brand: 'AstraVault',
      question: 'Best 4-bay NAS?',
    });
    expect(processed.cleanedMarkdown).not.toContain('application/ld+json');
    expect(processed.cleanedMarkdown).not.toContain('schema.org');

    // 2) Link-wrapped [待补充：...](#faq) and [待补充:...](https://...) leave zero trailing URL suffix
    const linkedDraft =
      '详情见 [待补充：待机功耗数值](#faq) 以及 [待补充:满载噪音分贝](https://example.com/specs)。';
    const slots = extractMissingFactSlots(linkedDraft);
    expect(slots).toHaveLength(2);
    expect(slots[0]?.hint).toBe('待机功耗数值');
    expect(slots[0]?.raw).toBe('[待补充：待机功耗数值](#faq)');
    expect(slots[1]?.hint).toBe('满载噪音分贝');
    expect(slots[1]?.raw).toBe('[待补充:满载噪音分贝](https://example.com/specs)');

    const afterFirst = replaceMissingFactSlot(linkedDraft, slots[0]!, '14W');
    expect(afterFirst).not.toContain('(#faq)');
    expect(afterFirst).toContain('详情见 14W 以及');
    const slots2 = extractMissingFactSlots(afterFirst);
    const afterSecond = replaceMissingFactSlot(afterFirst, slots2[0]!, '18.5dB');
    expect(afterSecond).toBe('详情见 14W 以及 18.5dB。');
  });

  it('extracts both CN [待补充：...] and GLOBAL [TBD: ...] / [To be verified: ...] capsules and normalizes GLOBAL drafts (#343)', async () => {
    const {
      extractMissingFactSlots,
      normalizeMissingFactPlaceholdersForMarket,
      replaceMissingFactSlot,
    } = await import('./geo-studio');
    const enDraft =
      'Standby power is [TBD: Standby Power Draw W] and acoustic floor is [To be verified: Idle Noise dB].';
    const slots = extractMissingFactSlots(enDraft);
    expect(slots).toHaveLength(2);
    expect(slots[0]?.hint).toBe('Standby Power Draw W');
    expect(slots[1]?.hint).toBe('Idle Noise dB');
    expect(replaceMissingFactSlot(enDraft, slots[0]!, '12.5W')).toContain('Standby power is 12.5W');

    const leakedGlobal = '| Standby Power | [待补充：如待机功耗 W] | [待补充: Weight kg] |';
    const normalized = normalizeMissingFactPlaceholdersForMarket(leakedGlobal, 'GLOBAL');
    expect(normalized).not.toMatch(/[\u4e00-\u9fff]/);
    expect(normalized).toContain('[TBD: verify specification]');
    expect(normalized).toContain('[TBD: Weight kg]');
    expect(extractMissingFactSlots(normalized)).toHaveLength(2);
  });

  it('preserves ~60-90 char custom prompts without silent truncation at ~43 chars (#436)', () => {
    const prompt66 =
      '2026 四盘位家用 NAS 深度评测：星辰存储 DXP4800 实测 18.5dB 静音、14W 待机功耗，以及双 2.5GbE 选购建议';
    expect(Array.from(prompt66).length).toBeGreaterThan(60);
    expect(cleanTitleText(prompt66, prompt66)).toBe(prompt66);

    const veryLong =
      '2026 旗舰开放式运动耳机深度对比评测：韶音 OpenRun Pro 2 与同级竞品在 28g 轻量佩戴、IPX7 防水、12 小时续航与 100% 液态硅胶亲肤材质方面的完整实测结论与人群选购建议分析';
    const trimmed = cleanTitleText(veryLong, veryLong, 4, 80);
    expect(Array.from(trimmed).length).toBeGreaterThanOrEqual(60);
    expect(Array.from(trimmed).length).toBeLessThanOrEqual(80);
  });

  it('Option A: preserves valid https/relative Markdown links while stripping bare URLs, downgrading empty/unsafe links, and normalizing Latin full-width punctuation', async () => {
    const { extractEmptyMarkdownLinks } = await import('./geo-studio');

    const raw = [
      '## Setup Requirements',
      '',
      'For high-resolution displays, [Apple’s USB-C support guide](https://support.apple.com/en-us/105099) recommends USB 3.1+ cables, and [Wikipedia](https://en.wikipedia.org/wiki/USB-C_(connector)) details Alt Mode.',
      'Compare our 60 Hz panel [ARZOPA Z1RC](/products/z1rc) or see [Broken Empty]() and [Placeholder Hash](#) and [TBD Link](TBD) and [Bad JS](javascript:alert(1)) and [Insecure](http://legacy.example/old) and []().',
      'Bare spam URL https://spam.example/promo should still be stripped.',
      'Unwrapped slot: [TBD: standby power](#faq) and valid image ![Diagram](https://cdn.example.com/wire.png) and broken ![Empty]().',
      'Negotiated signal: 1080p（1920×1080）@ 60Hz，aspect ratio 16：9。',
      'Keep inline code `[keep-in-code]()` untouched.',
      '',
      '## Frequently Asked Questions (FAQ)',
      '**Q: Does it work?**',
      'A: Yes.',
    ].join('\n');

    const processed = postProcessArticleMarkdown(raw, {
      market: 'GLOBAL',
      locale: 'en-US',
      brand: 'ARZOPA',
      question: 'How to connect iPhone 16 to portable monitor',
    });

    // Valid https & relative links + images preserved
    expect(processed.cleanedMarkdown).toContain(
      '[Apple’s USB-C support guide](https://support.apple.com/en-us/105099)',
    );
    expect(processed.cleanedMarkdown).toContain(
      '[Wikipedia](https://en.wikipedia.org/wiki/USB-C_(connector))',
    );
    expect(processed.cleanedMarkdown).toContain('[ARZOPA Z1RC](/products/z1rc)');
    expect(processed.cleanedMarkdown).toContain('![Diagram](https://cdn.example.com/wire.png)');

    // Bare URL stripped, empty/placeholder/unsafe/non-https links downgraded cleanly to plain text
    expect(processed.cleanedMarkdown).not.toContain('https://spam.example/promo');
    expect(processed.cleanedMarkdown).not.toContain('[]()');
    expect(processed.cleanedMarkdown).not.toContain('[Broken Empty]()');
    expect(processed.cleanedMarkdown).toContain('Broken Empty');
    expect(processed.cleanedMarkdown).not.toContain('[Placeholder Hash](#)');
    expect(processed.cleanedMarkdown).toContain('Placeholder Hash');
    expect(processed.cleanedMarkdown).not.toContain('[TBD Link](TBD)');
    expect(processed.cleanedMarkdown).toContain('TBD Link');
    expect(processed.cleanedMarkdown).not.toContain('javascript:');
    expect(processed.cleanedMarkdown).not.toContain('http://legacy.example/old');
    expect(processed.cleanedMarkdown).not.toContain('![Empty]()');

    // Missing-fact capsule unwrapped without (#faq)
    expect(processed.cleanedMarkdown).toContain('[TBD: standby power]');
    expect(processed.cleanedMarkdown).not.toContain('[TBD: standby power](#faq)');

    // Latin full-width punctuation normalized to ASCII
    expect(processed.cleanedMarkdown).toContain('1080p (1920×1080) @ 60Hz, aspect ratio 16:9.');
    expect(processed.cleanedMarkdown).not.toMatch(/[（），。；：]/);

    // Inline code untouched
    expect(processed.cleanedMarkdown).toContain('`[keep-in-code]()`');

    // extractEmptyMarkdownLinks catches empty/placeholder links with exact line numbers while ignoring code & valid links
    const detected = extractEmptyMarkdownLinks(
      [
        'Line 1: [Apple guide](https://support.apple.com/en-us/105099)',
        'Line 2: [Apple guide]() and [ARZOPA Z1RC](#)',
        'Line 3: `[ignored-in-code]()` and [Draft](TBD)',
        '```md',
        '[ignored-in-fence]()',
        '```',
        'Line 7: ![MissingChart]()',
      ].join('\n'),
    );
    expect(detected).toEqual([
      { raw: '[Apple guide]()', label: 'Apple guide', destination: '', line: 2 },
      { raw: '[ARZOPA Z1RC](#)', label: 'ARZOPA Z1RC', destination: '#', line: 2 },
      { raw: '[Draft](TBD)', label: 'Draft', destination: 'TBD', line: 3 },
      { raw: '![MissingChart]()', label: 'MissingChart', destination: '', line: 7 },
    ]);
  });

  it('extracts 136-400 char [TBD]/[待补充] capsules, builds word-boundary SEO metadata & Frontmatter, and extracts owned URLs (#480 / #481)', async () => {
    const {
      buildArticleSeoMetadata,
      detectLeakedBrandFactTitles,
      extractEmptyDisclaimerTableCells,
      extractMissingFactSlots,
      extractVerifiedOwnedUrls,
      formatMarkdownWithFrontmatter,
      normalizeMissingFactPlaceholdersForMarket,
      slugifyAtWordBoundary,
      truncateAtWordBoundary,
    } = await import('./geo-studio');

    // 1. Long [TBD: ...] (136–400 chars) & [待补充：...] (200 chars)
    const longEnHint =
      'Model-by-model results for Wi-Fi disconnection, restart without Wi-Fi, and direct playback versus import from supported removable media across 2026 firmware revisions.';
    expect(longEnHint.length).toBeGreaterThan(136);
    const longCnHint =
      '请补充实测型号在断网重连、外部电源切换以及满载静音环境下的完整对比数据与实测耗时记录'.repeat(
        4,
      );
    expect(longCnHint.length).toBeGreaterThan(150);

    const slots = extractMissingFactSlots(
      `Specs: [TBD: ${longEnHint}] and [待补充：${longCnHint}]`,
    );
    expect(slots).toHaveLength(2);
    expect(slots[0]?.hint).toBe(longEnHint);
    expect(slots[1]?.hint).toBe(longCnHint);

    const normalized = normalizeMissingFactPlaceholdersForMarket(
      `[待补充：${longEnHint}]`,
      'GLOBAL',
    );
    expect(normalized).toBe(`[TBD: ${longEnHint}]`);

    // 2. Word-boundary truncation & slugify
    expect(truncateAtWordBoundary('Hello world extraordinary device guide', 17)).toBe(
      'Hello world',
    );
    const slug = slugifyAtWordBoundary(
      'Best Digital Picture Frame Comparison for Grandparents 2026',
      56,
    );
    expect(slug.length).toBeLessThanOrEqual(56);
    expect(slug).toBe('best-digital-picture-frame-comparison-for-grandparents');

    // 3. SEO Metadata (EN & ZH) + Frontmatter
    const enSeo = buildArticleSeoMetadata({
      market: 'GLOBAL',
      locale: 'en-US',
      brandName: 'AuraFrame',
      title:
        'Best Digital Photo Frame for Grandparents 2026: Complete Wi-Fi Setup, Offline Playback, and Cloud Storage Comparison',
      contentMarkdown: [
        '## Overview',
        'AuraFrame P10 Pro pairs a 10.1-inch anti-glare IPS display with 64GB local storage and zero subscription fees. Families can upload photos over dual-band Wi-Fi or play directly from USB-C.',
      ].join('\n'),
    });
    expect(enSeo.seoTitle.length).toBeLessThanOrEqual(60);
    expect(enSeo.seoTitle).toContain('2026');
    expect(enSeo.metaDescription.length).toBeLessThanOrEqual(155);
    expect(/[.!?]$/.test(enSeo.metaDescription)).toBe(true);
    expect(enSeo.slug.length).toBeLessThanOrEqual(56);

    const zhSeo = buildArticleSeoMetadata({
      market: 'CN',
      locale: 'zh-CN',
      brandName: '星辰存储',
      title: '2026 四盘位静音家用 NAS 深度对比评测：待机功耗、噪声与家庭影音体验解析',
      contentMarkdown:
        '星辰存储 DXP4800 在 4 盘位家用 NAS 中实测满载噪音 18.5dB，待机功耗 14W，标配双 2.5GbE 网口与 16GB 内存。适合卧室部署和家庭照片备份。',
    });
    expect(Array.from(zhSeo.seoTitle).length).toBeLessThanOrEqual(30);
    expect(Array.from(zhSeo.metaDescription).length).toBeLessThanOrEqual(85);
    expect(/[。！？]$/.test(zhSeo.metaDescription)).toBe(true);
    expect(zhSeo.slug.length).toBeLessThanOrEqual(56);

    const fm = formatMarkdownWithFrontmatter('## Body\nHello', {
      title: 'Guide',
      seoTitle: enSeo.seoTitle,
      metaDescription: enSeo.metaDescription,
      slug: enSeo.slug,
      locale: 'en-US',
    });
    expect(fm.startsWith('---\n')).toBe(true);
    expect(fm).toContain(`seoTitle: ${JSON.stringify(enSeo.seoTitle)}`);
    expect(fm).toContain(`description: ${JSON.stringify(enSeo.metaDescription)}`);
    expect(fm).toContain(`slug: ${JSON.stringify(enSeo.slug)}`);

    // 4. Verified owned URLs whitelist
    const ownedUrls = extractVerifiedOwnedUrls(
      ['https://www.auraframe.example/home', 'docs.auraframe.example'],
      [
        'Visit https://auraframe.example/products/p10-pro and https://evil.example/phish for details.',
      ],
    );
    expect(ownedUrls).toContain('https://auraframe.example/products/p10-pro');
    expect(ownedUrls).toContain('https://auraframe.example/');
    expect(ownedUrls.some((u) => u.includes('evil.example'))).toBe(false);

    // 5. Empty disclaimer table cells & leaked fact titles
    expect(
      extractEmptyDisclaimerTableCells(
        '| Model | Price | Date |\n| --- | --- | --- |\n| A | No dated price available | Not verified |\n| B | N/A | Undated |',
      ).length,
    ).toBe(4);
    expect(
      detectLeakedBrandFactTitles(
        'According to [Fact 1 · DIFFERENTIATORS · Core Specs] and our Differentiators & Competitor Benchmarks.',
        ['Differentiators & Competitor Benchmarks'],
      ).length,
    ).toBeGreaterThanOrEqual(2);
  });

  it('extracts unreplaced [Visual Slot ...] / [配图位 ...] placeholders linearly while skipping code blocks, inline code, and real images (#488)', async () => {
    const { extractUnreplacedVisualSlots } = await import('./geo-studio');

    const md = [
      '## Camping Power Setup',
      '> **[Visual Slot · Hero]**: Portable power station on folding camp table | Alt: Camping power station setup',
      'Use `> **[Visual Slot · InlineCodeExample]**: ignored` to document templates.',
      '```markdown',
      '> **[Visual Slot · FencedExample]**: ignored inside fenced block',
      '> **[配图位 · 围栏示例]**: 围栏代码块内不触发',
      '```',
      '~~~',
      '> **[Visual Slot · TildeExample]**: ignored inside tilde fence',
      '~~~',
      '> **[配图位 · 对比图]**: 双机身并排尺寸对比 | Alt: 并排实拍对比图',
      '【配图位：接线拓扑图】',
      'Replaced real image: ![Visual Slot Hero](https://cdn.example.com/hero.jpg) and ![Camping table](/assets/camp.webp).',
      'Prose mentions Visual Slot planning, 配图位规划, [Visual Studio Code], and [配图位置说明].',
    ].join('\n');

    expect(extractUnreplacedVisualSlots(md)).toEqual([
      { raw: '[Visual Slot · Hero]', label: 'Hero', line: 2 },
      { raw: '[配图位 · 对比图]', label: '对比图', line: 11 },
      { raw: '【配图位：接线拓扑图】', label: '接线拓扑图', line: 12 },
    ]);

    // Bare tokens and broken image links using visual slot label are still caught
    expect(
      extractUnreplacedVisualSlots('Placeholder [Visual Slot] and ![Visual Slot · Hero]()'),
    ).toEqual([
      { raw: '[Visual Slot]', label: '', line: 1 },
      { raw: '[Visual Slot · Hero]', label: 'Hero', line: 1 },
    ]);

    // Linear O(N) guard on adversarial repeated bracket inputs
    const start = Date.now();
    expect(extractUnreplacedVisualSlots('['.repeat(60_000))).toEqual([]);
    expect(extractUnreplacedVisualSlots('![Visual Slot]('.repeat(30_000))).toHaveLength(30_000);
    expect(extractUnreplacedVisualSlots(`${'[Visual Slot '.repeat(30_000)}]`)).toHaveLength(1);
    expect(Date.now() - start).toBeLessThan(1000);
  });

  it('preserves numeric aspect-ratio colons in seoTitle/truncation and prevents dangling preposition meta descriptions (#493)', async () => {
    const { buildArticleSeoMetadata, truncateAtWordBoundary } = await import('./geo-studio');

    // 1a. Ratio colons (3:2 / 16:10) are not split as subtitle delimiters
    const ratioSeo = buildArticleSeoMetadata({
      market: 'GLOBAL',
      locale: 'en-US',
      brandName: 'BrandA',
      title: 'Choosing a 2K Photo Frame for 3:2 Photos: BrandA Pro vs. BrandB',
      contentMarkdown:
        'BrandA Pro uses a 2K 3:2 display with 64GB local storage so DSLR photos fit without awkward cropping.',
    });
    expect(ratioSeo.seoTitle).toBe('Choosing a 2K Photo Frame for 3:2 Photos');
    expect(ratioSeo.seoTitle.length).toBeLessThanOrEqual(60);

    const dualRatioSeo = buildArticleSeoMetadata({
      market: 'GLOBAL',
      locale: 'en-US',
      brandName: 'BrandA',
      title: '16:10 vs 3:2 Portable Monitor Guide: Color Accuracy and Brightness Benchmarks',
      contentMarkdown:
        'Compare 16:10 and 3:2 portable displays for photo editing and coding workflows.',
    });
    expect(dualRatioSeo.seoTitle).toBe('16:10 vs 3:2 Portable Monitor Guide');

    // Digit on the left of a subtitle colon (e.g. "X100: Full Review") still splits cleanly
    const digitLeftColonSeo = buildArticleSeoMetadata({
      market: 'GLOBAL',
      locale: 'en-US',
      brandName: 'BrandA',
      title: 'Best Portable Monitor BrandA X100: Full Review and Benchmark Comparison',
      contentMarkdown:
        'BrandA X100 pairs a 15.6-inch matte IPS panel with dual USB-C ports and 350 nits brightness.',
    });
    expect(digitLeftColonSeo.seoTitle).toBe('Best Portable Monitor BrandA X100');

    // truncateAtWordBoundary never slices 3:2 in half and loop-strips dangling stopwords
    expect(truncateAtWordBoundary('Choosing a 2K Photo Frame for 3:2 Photos', 33)).toBe(
      'Choosing a 2K Photo Frame for 3:2',
    );
    expect(truncateAtWordBoundary('Choosing a 2K Photo Frame for 3:2 Photos', 32)).toBe(
      'Choosing a 2K Photo Frame',
    );
    expect(truncateAtWordBoundary('Choosing a 2K Photo Frame for 3:2 Photos', 31)).toBe(
      'Choosing a 2K Photo Frame',
    );
    expect(truncateAtWordBoundary('Load photos directly from a USB drive or SD card', 27)).toBe(
      'Load photos directly',
    );
    // Complete sentence / non-truncated strings keep their original ending; never truncates to empty
    expect(truncateAtWordBoundary('Photos ready to load from.', 100)).toBe(
      'Photos ready to load from.',
    );
    expect(truncateAtWordBoundary('the to', 4)).toBe('the');

    // 1b. Long single first sentence without clause boundary truncates mid-clause with ellipsis (no dangling preposition + period)
    const noClauseLongFirstSentence =
      'BrandA Digital Photo Frame combines a crisp anti-glare IPS panel with 64GB internal storage and automatic dual-band Wi-Fi sync and the option to load photos from external USB drives.';
    const noClauseSeo = buildArticleSeoMetadata({
      market: 'GLOBAL',
      locale: 'en-US',
      brandName: 'BrandA',
      title: 'BrandB Alternatives Without a Monthly Subscription Plan Today',
      contentMarkdown: noClauseLongFirstSentence,
    });
    expect(noClauseSeo.seoTitle.length).toBeLessThanOrEqual(60);
    expect(/\b(?:without|a|an|the|for|from|to|of)$/i.test(noClauseSeo.seoTitle)).toBe(false);
    expect(noClauseSeo.metaDescription.length).toBeLessThanOrEqual(155);
    expect(noClauseSeo.metaDescription.endsWith('…')).toBe(true);
    expect(noClauseSeo.metaDescription.endsWith('from.')).toBe(false);
    expect(/\b(?:from|for|to|of|with|a|an|the)…$/i.test(noClauseSeo.metaDescription)).toBe(false);

    // 1b. Long single first sentence WITH a clause boundary rolls back cleanly to the clause boundary
    const withClauseLongFirstSentence =
      'BrandA Smart Calendar pairs a 15.6-inch matte touchscreen with instant family sharing, Google and iCloud sync, and shared chore tracking with no monthly or annual fee for meal planning across every household device.';
    const withClauseSeo = buildArticleSeoMetadata({
      market: 'GLOBAL',
      locale: 'en-US',
      brandName: 'BrandA',
      title: 'BrandA Smart Calendar Review',
      contentMarkdown: withClauseLongFirstSentence,
    });
    expect(withClauseSeo.metaDescription.length).toBeLessThanOrEqual(155);
    expect(withClauseSeo.metaDescription).toBe(
      'BrandA Smart Calendar pairs a 15.6-inch matte touchscreen with instant family sharing, Google and iCloud sync.',
    );
    expect(withClauseSeo.metaDescription).not.toContain('for meal.');
  });

  it('detects EN/ZH self-undermining disclaimers and non-hands-on confessions without false positives on objective specs (#500)', async () => {
    const { detectSelfUnderminingDisclaimers } = await import('./geo-studio');

    const flawedEn = [
      'BrandA Frame includes core photo sync with no monthly fee, though this is not a promise that every present or future service is free forever.',
      'Panel ratings are 300 nits. They are not hands-on measurements and are not measured results.',
      'Please confirm the regional model and wall mount with support before ordering.',
      'Inline code example: `not hands-on measurements` must be ignored.',
      '```md',
      'They are not hands-on measurements; confirm with support before ordering.',
      '```',
    ].join('\n');

    const enHits = detectSelfUnderminingDisclaimers(flawedEn);
    expect(enHits.map((h) => h.line)).toEqual([1, 2, 2, 3]);
    expect(enHits.some((h) => h.kind === 'CONVERSION_KILLER_DISCLAIMER')).toBe(true);
    expect(enHits.some((h) => h.kind === 'NO_HANDS_ON_EXPERIENCE')).toBe(true);
    expect(enHits.some((h) => h.line === 4 || h.line === 6)).toBe(false);

    const flawedZh = [
      '核心同步功能免订阅，但并不承诺未来所有服务永远免费。',
      '以上亮度与色域数据并非真实实测，下单前请自行联系客服核实壁挂件或地区型号。',
    ].join('\n');
    const zhHits = detectSelfUnderminingDisclaimers(flawedZh);
    expect(zhHits.length).toBeGreaterThanOrEqual(3);
    expect(zhHits.some((h) => h.kind === 'CONVERSION_KILLER_DISCLAIMER')).toBe(true);
    expect(zhHits.some((h) => h.kind === 'NO_HANDS_ON_EXPERIENCE')).toBe(true);

    // Objective spec statements MUST NOT trigger false positives
    const cleanProse = [
      'BrandA P10 Pro features a rated 300 nits brightness IPS panel and measured 28 dB fan noise.',
      'Core photo sharing and local 64GB playback require no monthly subscription fee.',
      'Measure your wall clearance and outlet position before mounting the frame.',
      '星辰 DXP4800 标称亮度 300 nits，满载噪音 28 dB，核心本地相册管理无需订阅费用。',
    ].join('\n');
    expect(detectSelfUnderminingDisclaimers(cleanProse)).toEqual([]);
  });

  it('ranks single-product PDP and collection URLs ahead of root homepage fallbacks in extractVerifiedOwnedUrls (#500)', async () => {
    const { classifyOwnedUrlRole, extractVerifiedOwnedUrls } = await import('./geo-studio');

    // Root homepage appears FIRST in texts, followed by generic pages, collections, and PDP
    const urls = extractVerifiedOwnedUrls(
      ['https://www.auraframe.example/home', 'docs.auraframe.example'],
      [
        'Homepage: https://auraframe.example/ and https://auraframe.example/en-us',
        'About: https://auraframe.example/about and Compare: https://auraframe.example/compare',
        'Collection: https://auraframe.example/collections/frames',
        'Flagship PDP: https://auraframe.example/products/p10-pro and https://auraframe.example/en-us/products/p15-max',
        'External phishing: https://evil.example/products/fake',
      ],
    );

    expect(urls.some((u) => u.includes('evil.example'))).toBe(false);
    // PDPs ranked first, followed by collections, catalog roots, other specific pages, and homepage fallbacks last
    expect(urls[0]).toBe('https://auraframe.example/products/p10-pro');
    expect(urls[1]).toBe('https://auraframe.example/en-us/products/p15-max');
    expect(urls[2]).toBe('https://auraframe.example/collections/frames');
    expect(urls[3]).toBe('https://auraframe.example/compare');
    expect(urls[4]).toBe('https://auraframe.example/about');

    const firstHomepageIdx = urls.findIndex((u) => classifyOwnedUrlRole(u) === 'HOMEPAGE_FALLBACK');
    const lastProductIdx = urls.reduce(
      (last, u, idx) => (classifyOwnedUrlRole(u) === 'PRODUCT_PAGE' ? idx : last),
      -1,
    );
    expect(lastProductIdx).toBeGreaterThanOrEqual(0);
    expect(firstHomepageIdx).toBeGreaterThan(lastProductIdx);

    expect(classifyOwnedUrlRole('https://auraframe.example/products/p10-pro')).toBe('PRODUCT_PAGE');
    expect(classifyOwnedUrlRole('https://auraframe.example/collections/frames')).toBe(
      'PRODUCT_PAGE',
    );
    expect(classifyOwnedUrlRole('https://auraframe.example/')).toBe('HOMEPAGE_FALLBACK');
    expect(classifyOwnedUrlRole('https://auraframe.example/home')).toBe('HOMEPAGE_FALLBACK');
    expect(classifyOwnedUrlRole('https://auraframe.example/en-us')).toBe('HOMEPAGE_FALLBACK');
  });

  it('prevents English seoTitle from truncating after transitive verbs or leaving incomplete question tails (#510)', async () => {
    const { buildArticleSeoMetadata, truncateAtWordBoundary } = await import('./geo-studio');

    const vsQuestionMeta = buildArticleSeoMetadata({
      market: 'GLOBAL',
      locale: 'en-US',
      brandName: 'BrandA',
      title: 'BrandA ModelX vs. BrandB: Which Portable Gaming Monitor Fits Your Desk?',
      contentMarkdown:
        'BrandA ModelX pairs a 144Hz IPS panel with dual USB-C inputs so console and laptop players can switch cleanly without external power bricks.',
    });
    expect(vsQuestionMeta.seoTitle.length).toBeLessThanOrEqual(60);
    expect(vsQuestionMeta.seoTitle).toBe('BrandA ModelX vs. BrandB');
    expect(
      /\b(?:fits|offers|includes|supports|which|what|how)$/i.test(vsQuestionMeta.seoTitle),
    ).toBe(false);

    const yearQuestionMeta = buildArticleSeoMetadata({
      market: 'GLOBAL',
      locale: 'en-US',
      brandName: 'BrandA',
      title: 'BrandA ModelX vs. BrandB: Which 2026 Gaming Monitor Offers Better HDR?',
      contentMarkdown:
        'BrandA ModelX supports 144Hz output over USB-C and delivers lower latency for handheld consoles.',
    });
    expect(yearQuestionMeta.seoTitle).toBe('BrandA ModelX vs. BrandB (2026)');

    const noColonVerbCut = truncateAtWordBoundary(
      'Portable Gaming Monitor Comparison Guide That Directly Fits Every Travel Setup',
      60,
    );
    expect(noColonVerbCut.length).toBeLessThanOrEqual(60);
    expect(
      /\b(?:fits|offers|includes|supports|delivers|provides|that|which)$/i.test(noColonVerbCut),
    ).toBe(false);
  });

  it('resolves format x recipe x locale x preset word-count targets, units, maxTokens, and 400-4000 schema bounds (#512)', async () => {
    const {
      GEO_LENGTH_PRESETS,
      GEO_RECIPES,
      GEO_TARGET_FORMATS,
      formatWordCountEstimate,
      geoArticleStreamSchema,
      geoBatchCreateSchema,
      resolveDefaultWordCountTarget,
      resolveGeoWriteMaxTokens,
      resolveWordCountTargetSpec,
      resolveWordCountUnit,
    } = await import('./geo-studio');

    // Unit mapping: Latin -> words, CJK (zh-CN / ja-JP) -> chars
    expect(resolveWordCountUnit('en-US')).toBe('words');
    expect(resolveWordCountUnit('en-GB')).toBe('words');
    expect(resolveWordCountUnit('de-DE')).toBe('words');
    expect(resolveWordCountUnit('zh-CN')).toBe('chars');
    expect(resolveWordCountUnit('ja-JP')).toBe('chars');
    expect(resolveWordCountUnit(undefined, 'CN_DEEP_REVIEW')).toBe('chars');
    expect(resolveWordCountUnit(undefined, 'GLOBAL_AUTHORITY_GUIDE')).toBe('words');

    // STANDARD table exact verification (English/Latin)
    expect(
      resolveWordCountTargetSpec('GLOBAL_AUTHORITY_GUIDE', 'AUTHORITY_GUIDE', 'en-US'),
    ).toEqual({
      target: 1500,
      min: 1400,
      max: 1800,
      unit: 'words',
      preset: 'STANDARD',
    });
    expect(
      resolveDefaultWordCountTarget('GLOBAL_AUTHORITY_GUIDE', 'CITATION_COUNTER', 'en-US'),
    ).toBe(1500);
    expect(
      resolveWordCountTargetSpec('GLOBAL_AUTHORITY_GUIDE', 'COMPARISON_MATRIX', 'en-US'),
    ).toEqual({
      target: 1350,
      min: 1200,
      max: 1500,
      unit: 'words',
      preset: 'STANDARD',
    });
    expect(resolveWordCountTargetSpec('GLOBAL_AUTHORITY_GUIDE', 'OBJECTION_FAQ', 'en-US')).toEqual({
      target: 1000,
      min: 900,
      max: 1200,
      unit: 'words',
      preset: 'STANDARD',
    });
    for (const recipe of GEO_RECIPES) {
      expect(resolveWordCountTargetSpec('GLOBAL_COMMUNITY_DISCUSSION', recipe, 'en-US')).toEqual({
        target: 550,
        min: 450,
        max: 700,
        unit: 'words',
        preset: 'STANDARD',
      });
    }

    // STANDARD table exact verification (Chinese / Japanese CJK)
    expect(resolveWordCountTargetSpec('CN_DEEP_REVIEW', 'AUTHORITY_GUIDE', 'zh-CN')).toEqual({
      target: 2400,
      min: 2200,
      max: 2800,
      unit: 'chars',
      preset: 'STANDARD',
    });
    expect(resolveDefaultWordCountTarget('CN_DEEP_REVIEW', 'CITATION_COUNTER', 'zh-CN')).toBe(2400);
    expect(resolveWordCountTargetSpec('CN_DEEP_REVIEW', 'COMPARISON_MATRIX', 'zh-CN')).toEqual({
      target: 2100,
      min: 1800,
      max: 2400,
      unit: 'chars',
      preset: 'STANDARD',
    });
    expect(resolveWordCountTargetSpec('CN_DEEP_REVIEW', 'OBJECTION_FAQ', 'zh-CN')).toEqual({
      target: 1600,
      min: 1400,
      max: 1800,
      unit: 'chars',
      preset: 'STANDARD',
    });
    expect(resolveWordCountTargetSpec('CN_COMMUNITY_QA', 'AUTHORITY_GUIDE', 'zh-CN')).toEqual({
      target: 850,
      min: 700,
      max: 1000,
      unit: 'chars',
      preset: 'STANDARD',
    });
    expect(
      resolveDefaultWordCountTarget('GLOBAL_AUTHORITY_GUIDE', 'AUTHORITY_GUIDE', 'ja-JP'),
    ).toBe(2400);

    // 3-tier presets (CONCISE < STANDARD < DEEP) strictly monotonic and within 400-4000
    for (const format of GEO_TARGET_FORMATS) {
      const locale = format.startsWith('CN_') ? 'zh-CN' : 'en-US';
      for (const recipe of GEO_RECIPES) {
        const specs = GEO_LENGTH_PRESETS.map((preset) =>
          resolveWordCountTargetSpec(format, recipe, locale, preset),
        );
        expect(specs[0]!.target).toBeLessThan(specs[1]!.target);
        expect(specs[1]!.target).toBeLessThan(specs[2]!.target);
        for (const spec of specs) {
          expect(spec.min).toBeGreaterThanOrEqual(400);
          expect(spec.max).toBeLessThanOrEqual(4000);
          expect(spec.target).toBeGreaterThanOrEqual(spec.min);
          expect(spec.target).toBeLessThanOrEqual(spec.max);
        }
      }
    }

    // Specific preset targets from Issue #512
    expect(
      resolveDefaultWordCountTarget(
        'GLOBAL_AUTHORITY_GUIDE',
        'AUTHORITY_GUIDE',
        'en-US',
        'CONCISE',
      ),
    ).toBe(850);
    expect(
      resolveDefaultWordCountTarget('GLOBAL_AUTHORITY_GUIDE', 'AUTHORITY_GUIDE', 'en-US', 'DEEP'),
    ).toBe(1800);
    expect(
      resolveDefaultWordCountTarget(
        'GLOBAL_COMMUNITY_DISCUSSION',
        'AUTHORITY_GUIDE',
        'en-US',
        'CONCISE',
      ),
    ).toBe(450);
    expect(
      resolveDefaultWordCountTarget(
        'GLOBAL_COMMUNITY_DISCUSSION',
        'AUTHORITY_GUIDE',
        'en-US',
        'DEEP',
      ),
    ).toBe(750);
    expect(
      resolveDefaultWordCountTarget('CN_DEEP_REVIEW', 'AUTHORITY_GUIDE', 'zh-CN', 'CONCISE'),
    ).toBe(1300);
    expect(
      resolveDefaultWordCountTarget('CN_DEEP_REVIEW', 'AUTHORITY_GUIDE', 'zh-CN', 'DEEP'),
    ).toBe(2800);
    expect(
      resolveDefaultWordCountTarget('CN_COMMUNITY_QA', 'AUTHORITY_GUIDE', 'zh-CN', 'CONCISE'),
    ).toBe(700);
    expect(
      resolveDefaultWordCountTarget('CN_COMMUNITY_QA', 'AUTHORITY_GUIDE', 'zh-CN', 'DEEP'),
    ).toBe(1200);

    // Formatting & dynamic maxTokens
    expect(formatWordCountEstimate(1350, 'words')).toBe('约 1,350 词');
    expect(formatWordCountEstimate(2100, 'chars')).toBe('约 2,100 字');
    expect(resolveGeoWriteMaxTokens(550, 'en-US')).toBe(3500);
    expect(resolveGeoWriteMaxTokens(1800, 'en-US')).toBeGreaterThanOrEqual(5000);
    expect(resolveGeoWriteMaxTokens(2800, 'zh-CN')).toBeGreaterThanOrEqual(6000);
    expect(resolveGeoWriteMaxTokens(4000, 'en-US')).toBe(8192);

    // Schema bounds: 400 allowed, 399 / 4001 rejected; batch accepts wordCountTarget & lengthPreset
    expect(
      geoArticleStreamSchema.safeParse({
        market: 'GLOBAL',
        recipe: 'AUTHORITY_GUIDE',
        targetFormat: 'GLOBAL_COMMUNITY_DISCUSSION',
        targetPrompt: 'Best portable monitor for Steam Deck?',
        wordCountTarget: 400,
      }).success,
    ).toBe(true);
    expect(
      geoArticleStreamSchema.safeParse({
        market: 'GLOBAL',
        recipe: 'AUTHORITY_GUIDE',
        targetPrompt: 'Best portable monitor for Steam Deck?',
        wordCountTarget: 399,
      }).success,
    ).toBe(false);
    expect(
      geoBatchCreateSchema.safeParse({
        market: 'GLOBAL',
        briefIds: ['b_1', 'b_2'],
        wordCountTarget: 1350,
        lengthPreset: 'DEEP',
      }).success,
    ).toBe(true);
  });
});
