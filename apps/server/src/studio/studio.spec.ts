import { describe, expect, it, vi } from 'vitest';
import {
  detectLocaleLeakage,
  resolveLocaleWritingDirective,
  type SupportedLocale,
} from '@geomix/shared';
import { ComplianceService } from '../infra/compliance';
import { LlmService, type LlmMessage } from '../infra/llm';
import type { BrandFactIndexRunner } from '../brands/brand-fact-index.runner';
import { StudioGenerationService, buildGeoWriteMessages } from './studio-generation.service';
import { GeoBatchRunner } from './geo-batch.runner';
import { presentGeoArticle } from './studio.mapper';
import { StudioService } from './studio.service';
import type { PrismaService } from '../prisma/prisma.service';
import type { BrandsService } from '../brands/brands.service';
import type { FreeActionRateLimiter } from '../common/free-action-rate-limiter';
import type { BillingService } from '../billing/billing.service';
import type { QuotaService } from '../billing/quota.service';

function makeFactRunner(
  snippets: Array<{ factId: string; slot: 'PRODUCT_SPECS'; title: string; content: string }>,
) {
  return {
    retrieveRelevantBrandFacts: vi.fn(async () =>
      snippets.map((s) => ({ ...s, source: 'direct' as const })),
    ),
  } as unknown as BrandFactIndexRunner;
}

describe('StudioGenerationService & GeoBatchRunner unit tests', () => {
  it('generates cross-lingual native English GLOBAL draft preserving Best/Top/100% from Chinese BrandFacts', async () => {
    const llm = LlmService.fromEnv({ LLM_PROVIDERS: '{}' });
    const compliance = new ComplianceService();
    const facts = makeFactRunner([
      {
        factId: 'fact_cn_1',
        slot: 'PRODUCT_SPECS',
        title: '核心硬件参数',
        content:
          '搭载 Intel N100 处理器，实测满载噪音 18.5dB，待机功耗 14W，双 2.5GbE 网口，最高扩展 96TB，通过 ISO9001 认证。',
      },
    ]);
    const gen = new StudioGenerationService(llm, compliance, facts);
    const deltas: string[] = [];

    const result = await gen.streamArticle({
      tenantId: 'tenant_demo',
      articleId: 'ga_global_cross_001',
      brand: { id: 'brand_1', name: '星辰存储', category: 'Home NAS' },
      market: {
        id: 'mkt_global_1',
        market: 'GLOBAL',
        locale: 'en-US',
        region: 'US',
        localBrandName: 'AstraVault',
        aliases: ['DXP4800'],
        ownedDomains: ['astravault.example.com'],
        competitors: ['Synology'],
      },
      recipe: 'AUTHORITY_GUIDE',
      targetFormat: 'GLOBAL_AUTHORITY_GUIDE',
      targetPrompt: 'Best 4-bay quiet home NAS 2026',
      outlineH2: [],
      targetFanOuts: ['18.5dB noise', '2.5GbE'],
      factSnippets: await gen.retrieveFacts('tenant_demo', 'brand_1', 'quiet home NAS'),
      matchedFactIds: ['fact_cn_1'],
      customForbiddenWords: ['BannedBuzzword'],
      reservationShadow: false,
      onDelta: (chunk) => {
        deltas.push(chunk);
      },
    });

    expect(deltas.length).toBeGreaterThanOrEqual(3);
    expect(result.contentMarkdown).toContain('Best');
    expect(result.contentMarkdown).toContain('Top');
    expect(result.contentMarkdown).toContain('100%');
    expect(result.contentMarkdown).toContain('AstraVault');
    expect(result.contentMarkdown).toContain('18.5dB');
    expect(result.contentMarkdown).not.toContain('常见问题');
    expect(result.contentHtml).toContain('<table>');
    expect(result.complianceFlags.some((f) => f.code === 'AD_LAW_SUPERLATIVE')).toBe(false);
    expect(result.evaluation.geoScore).toBeGreaterThanOrEqual(85);
    expect(result.evaluation.llmsTxtSnippet).toContain('# AstraVault');
  });

  it('emits clickable [待补充：...] capsule on [E2E_MISSING_FACT] and throws upstream error on [E2E_LLM_FAIL]', async () => {
    const llm = LlmService.fromEnv({ LLM_PROVIDERS: '{}' });
    const compliance = new ComplianceService();
    const gen = new StudioGenerationService(llm, compliance, makeFactRunner([]));

    const missingRes = await gen.generateArticle({
      tenantId: 'tenant_demo',
      articleId: 'ga_missing_001',
      brand: { id: 'b1', name: '星辰存储', category: '家用 NAS' },
      market: {
        id: 'm1',
        market: 'CN',
        locale: 'zh-CN',
        region: 'CN',
        localBrandName: '星辰存储',
        aliases: [],
        ownedDomains: ['star.example.com'],
        competitors: ['竞品A'],
      },
      recipe: 'COMPARISON_MATRIX',
      targetFormat: 'CN_DEEP_REVIEW',
      targetPrompt: '[E2E_MISSING_FACT] 四盘位 NAS 功耗实测',
      outlineH2: [],
      targetFanOuts: [],
      factSnippets: [],
      matchedFactIds: [],
      reservationShadow: true,
    });
    expect(missingRes.contentMarkdown).toContain('[待补充：如待机功耗 W]');

    await expect(
      gen.generateArticle({
        tenantId: 'tenant_demo',
        articleId: 'ga_fail_001',
        brand: { id: 'b1', name: '星辰存储', category: '家用 NAS' },
        market: {
          id: 'm1',
          market: 'CN',
          locale: 'zh-CN',
          region: 'CN',
          localBrandName: '星辰存储',
          aliases: [],
          ownedDomains: [],
          competitors: [],
        },
        recipe: 'AUTHORITY_GUIDE',
        targetFormat: 'CN_DEEP_REVIEW',
        targetPrompt: '[E2E_LLM_FAIL] 触发上游故障',
        outlineH2: [],
        targetFanOuts: [],
        factSnippets: [],
        matchedFactIds: [],
        reservationShadow: false,
      }),
    ).rejects.toMatchObject({ kind: 'upstream', reason: 'e2e_llm_fail' });
  });

  it('rejects fake output when global BILLING_MODE=STRICT (#321)', async () => {
    const prevMode = process.env.BILLING_MODE;
    process.env.BILLING_MODE = 'STRICT';
    try {
      const llm = LlmService.fromEnv({ LLM_PROVIDERS: '{}' });
      const gen = new StudioGenerationService(llm, new ComplianceService(), makeFactRunner([]));
      await expect(
        gen.generateArticle({
          tenantId: 'tenant_demo',
          articleId: 'ga_strict_reject_01',
          brand: { id: 'b1', name: '星辰', category: 'NAS' },
          market: {
            id: 'm1',
            market: 'CN',
            locale: 'zh-CN',
            region: 'CN',
            localBrandName: '星辰',
            aliases: [],
            ownedDomains: [],
            competitors: [],
          },
          recipe: 'AUTHORITY_GUIDE',
          targetFormat: 'CN_DEEP_REVIEW',
          targetPrompt: '家用 NAS 怎么选',
          outlineH2: [],
          targetFanOuts: [],
          factSnippets: [],
          matchedFactIds: [],
          reservationShadow: false,
        }),
      ).rejects.toMatchObject({ kind: 'upstream', reason: 'fake_fallback_rejected' });
    } finally {
      if (prevMode === undefined) delete process.env.BILLING_MODE;
      else process.env.BILLING_MODE = prevMode;
    }
  });

  it('processes GeoBatchRunner partial failure with exact per-item settle and refund', async () => {
    const settledUnits: string[] = [];
    const releasedUnits: string[] = [];
    let closedReservation: string | null = null;
    const createdArticles: Array<{ id: string; briefId: string | null }> = [];
    const briefStatuses = new Map<string, string>([
      ['brief_ok', 'WRITING'],
      ['brief_fail', 'WRITING'],
    ]);
    let jobStatus = 'QUEUED';
    let jobDone = 0;
    let jobFail = 0;

    const tx = {
      geoBatchJob: {
        findFirst: vi.fn(async () => ({
          id: 'gb_partial_01',
          tenantId: 'tenant_demo',
          brandId: 'brand_1',
          brandMarketId: 'mkt_cn',
          briefIds: ['brief_ok', 'brief_fail'],
          total: 2,
          doneCount: jobDone,
          failCount: jobFail,
          unitPrice: 10,
          reservationId: 'res_batch_01',
          status: jobStatus,
          lastError: null,
          brand: { id: 'brand_1', name: '星辰存储', category: '家用 NAS' },
          brandMarket: {
            id: 'mkt_cn',
            market: 'CN',
            locale: 'zh-CN',
            region: 'CN',
            localBrandName: '星辰存储',
            aliases: [],
            ownedDomains: ['star.example.com'],
            competitors: [{ name: '竞品A', aliases: [], domains: [] }],
          },
        })),
        updateMany: vi.fn(async (args: { data: Record<string, unknown> }) => {
          if (typeof args.data.status === 'string') jobStatus = args.data.status;
          if (typeof args.data.doneCount === 'number') jobDone = args.data.doneCount;
          if (typeof args.data.failCount === 'number') jobFail = args.data.failCount;
          return { count: 1 };
        }),
      },
      promptPreference: { findUnique: vi.fn(async () => null) },
      geoArticle: {
        findMany: vi.fn(async () => []),
        create: vi.fn(async (args: { data: { id: string; briefId: string | null } }) => {
          createdArticles.push({ id: args.data.id, briefId: args.data.briefId });
          return args.data;
        }),
        deleteMany: vi.fn(async () => ({ count: 0 })),
      },
      pointReservation: {
        findFirst: vi.fn(async () => ({ id: 'res_batch_01', shadow: false, status: 'OPEN' })),
      },
      geoBrief: {
        findFirst: vi.fn(async (args: { where: { id: string } }) => ({
          id: args.where.id,
          tenantId: 'tenant_demo',
          brandId: 'brand_1',
          brandMarketId: 'mkt_cn',
          status: briefStatuses.get(args.where.id) ?? 'OPEN',
          targetPrompt:
            args.where.id === 'brief_fail' ? '[E2E_LLM_FAIL] 触发失败' : '四盘位家用 NAS 推荐',
          suggestedTitle: args.where.id === 'brief_fail' ? '失败测试' : '四盘位静音指南',
          recommendedRecipe: 'AUTHORITY_GUIDE',
          targetFormat: 'CN_DEEP_REVIEW',
          outlineH2: [],
          targetFanOuts: [],
          sourceCitationUrl: null,
        })),
        updateMany: vi.fn(async (args: { where: { id: string }; data: { status: string } }) => {
          briefStatuses.set(args.where.id, args.data.status);
          return { count: 1 };
        }),
      },
    };

    const prisma = {
      base: {
        $transaction: vi.fn(async (fn: (client: typeof tx) => Promise<unknown>) => fn(tx)),
      },
    } as unknown as PrismaService;

    const billing = {
      settleGeoWriteUnit: vi.fn(async (args: { unitKey: string }) => {
        settledUnits.push(args.unitKey);
      }),
      releaseUnit: vi.fn(async (args: { unitKey: string }) => {
        releasedUnits.push(args.unitKey);
      }),
      close: vi.fn(async (args: { reservationId: string }) => {
        closedReservation = args.reservationId;
      }),
    } as unknown as BillingService;

    const quota = {
      applyArticleEvent: vi.fn(async () => undefined),
    } as unknown as QuotaService;

    const llm = LlmService.fromEnv({ LLM_PROVIDERS: '{}' });
    const compliance = new ComplianceService();
    const generation = new StudioGenerationService(llm, compliance, makeFactRunner([]));
    const runner = new GeoBatchRunner(prisma, billing, quota, generation, compliance);

    await runner.process({ tenantId: 'tenant_demo', jobId: 'gb_partial_01' });

    expect(createdArticles).toHaveLength(1);
    expect(createdArticles[0]?.briefId).toBe('brief_ok');
    expect(settledUnits).toEqual(['geo_batch:gb_partial_01:brief_ok']);
    expect(releasedUnits).toEqual(['geo_batch:gb_partial_01:brief_fail']);
    expect(closedReservation).toBe('res_batch_01');
    expect(briefStatuses.get('brief_ok')).toBe('DONE');
    expect(briefStatuses.get('brief_fail')).toBe('OPEN');
    expect(jobStatus).toBe('PARTIAL');
    expect(jobDone).toBe(1);
    expect(jobFail).toBe(1);
  });

  it('never leaks [FAKE] deltas for STRICT tenant even when global BILLING_MODE=SHADOW + LLM_FALLBACK_FAKE=true (#321 Probe 2.4d)', async () => {
    const prevMode = process.env.BILLING_MODE;
    process.env.BILLING_MODE = 'SHADOW';
    try {
      const llm = LlmService.fromEnv(
        {
          BILLING_MODE: 'SHADOW',
          LLM_FALLBACK_FAKE: 'true',
          DEEPSEEK_API_KEY: 'test-key',
          LLM_PROVIDERS: JSON.stringify({
            providers: {
              deepseek: {
                kind: 'openai',
                baseUrl: 'https://192.0.2.10/v1',
                apiKeyEnv: 'DEEPSEEK_API_KEY',
                cheapModel: 'deepseek-chat',
                qualityModel: 'deepseek-chat',
              },
            },
            route: { geo_write: { primary: 'deepseek', backup: [] } },
          }),
        },
        {
          streamTransport: async () => ({
            status: 503,
            headers: {},
            body: null,
            close: async () => undefined,
          }),
          resolver: {
            async resolve() {
              return [{ address: '192.0.2.10', family: 4 }];
            },
          },
          retryDelayMs: 0,
        },
      );
      const gen = new StudioGenerationService(llm, new ComplianceService(), makeFactRunner([]));
      const emittedDeltas: string[] = [];

      await expect(
        gen.streamArticle({
          tenantId: 'tenant_strict',
          articleId: 'ga_probe_24d_studio',
          brand: { id: 'b1', name: '星辰', category: 'NAS' },
          market: {
            id: 'm1',
            market: 'CN',
            locale: 'zh-CN',
            region: 'CN',
            localBrandName: '星辰',
            aliases: [],
            ownedDomains: [],
            competitors: [],
          },
          recipe: 'AUTHORITY_GUIDE',
          targetFormat: 'CN_DEEP_REVIEW',
          targetPrompt: '四盘位 NAS 推荐',
          outlineH2: [],
          targetFanOuts: [],
          factSnippets: [],
          matchedFactIds: [],
          reservationShadow: false,
          onDelta: (chunk) => {
            emittedDeltas.push(chunk);
          },
        }),
      ).rejects.toMatchObject({ kind: 'upstream', reason: 'fake_fallback_rejected' });

      expect(emittedDeltas).toHaveLength(0);
    } finally {
      if (prevMode === undefined) delete process.env.BILLING_MODE;
      else process.env.BILLING_MODE = prevMode;
    }
  });

  it('skips previously RELEASED unitKeys on GeoBatchRunner BullMQ retry and preserves failCount', async () => {
    const settledUnits: string[] = [];
    const releasedUnits: string[] = [];
    const createdArticles: Array<{ id: string; briefId: string | null }> = [];
    let jobStatus = 'RUNNING';
    let jobDone = 1;
    let jobFail = 0;

    const tx = {
      geoBatchJob: {
        findFirst: vi.fn(async () => ({
          id: 'gb_retry_01',
          tenantId: 'tenant_demo',
          brandId: 'brand_1',
          brandMarketId: 'mkt_cn',
          briefIds: ['brief_done', 'brief_prev_failed', 'brief_remaining'],
          total: 3,
          doneCount: 1,
          failCount: 1,
          unitPrice: 10,
          reservationId: 'res_retry_01',
          status: 'RUNNING',
          lastError: 'prior error',
          brand: { id: 'brand_1', name: '星辰存储', category: '家用 NAS' },
          brandMarket: {
            id: 'mkt_cn',
            market: 'CN',
            locale: 'zh-CN',
            region: 'CN',
            localBrandName: '星辰存储',
            aliases: [],
            ownedDomains: ['star.example.com'],
            competitors: [],
          },
        })),
        updateMany: vi.fn(async (args: { data: Record<string, unknown> }) => {
          if (typeof args.data.status === 'string') jobStatus = args.data.status;
          if (typeof args.data.doneCount === 'number') jobDone = args.data.doneCount;
          if (typeof args.data.failCount === 'number') jobFail = args.data.failCount;
          return { count: 1 };
        }),
      },
      promptPreference: { findUnique: vi.fn(async () => null) },
      geoArticle: {
        findMany: vi.fn(async () => [{ id: 'ga_done', briefId: 'brief_done' }]),
        create: vi.fn(async (args: { data: { id: string; briefId: string | null } }) => {
          createdArticles.push({ id: args.data.id, briefId: args.data.briefId });
          return args.data;
        }),
        deleteMany: vi.fn(async () => ({ count: 0 })),
      },
      pointReservation: {
        findFirst: vi.fn(async () => ({ id: 'res_retry_01', shadow: false, status: 'OPEN' })),
      },
      pointLog: {
        findMany: vi.fn(async () => [{ unitKey: 'geo_batch:gb_retry_01:brief_prev_failed' }]),
      },
      geoBrief: {
        findFirst: vi.fn(async (args: { where: { id: string } }) => ({
          id: args.where.id,
          tenantId: 'tenant_demo',
          brandId: 'brand_1',
          brandMarketId: 'mkt_cn',
          status: 'WRITING',
          targetPrompt: '家用 NAS 选购指南',
          suggestedTitle: '家用 NAS 选购指南',
          recommendedRecipe: 'AUTHORITY_GUIDE',
          targetFormat: 'CN_DEEP_REVIEW',
          outlineH2: [],
          targetFanOuts: [],
          sourceCitationUrl: null,
        })),
        updateMany: vi.fn(async () => ({ count: 1 })),
      },
    };

    const prisma = {
      base: {
        $transaction: vi.fn(async (fn: (client: typeof tx) => Promise<unknown>) => fn(tx)),
      },
    } as unknown as PrismaService;

    const billing = {
      settleGeoWriteUnit: vi.fn(async (args: { unitKey: string }) => {
        settledUnits.push(args.unitKey);
      }),
      releaseUnit: vi.fn(async (args: { unitKey: string }) => {
        releasedUnits.push(args.unitKey);
      }),
      close: vi.fn(async () => undefined),
    } as unknown as BillingService;

    const quota = {
      applyArticleEvent: vi.fn(async () => undefined),
    } as unknown as QuotaService;

    const llm = LlmService.fromEnv({ LLM_PROVIDERS: '{}' });
    const compliance = new ComplianceService();
    const generation = new StudioGenerationService(llm, compliance, makeFactRunner([]));
    const runner = new GeoBatchRunner(prisma, billing, quota, generation, compliance);

    await runner.process({ tenantId: 'tenant_demo', jobId: 'gb_retry_01' });

    expect(createdArticles.map((a) => a.briefId)).toEqual(['brief_remaining']);
    expect(settledUnits).toEqual(['geo_batch:gb_retry_01:brief_remaining']);
    expect(releasedUnits).toEqual([]);
    expect(jobStatus).toBe('PARTIAL');
    expect(jobDone).toBe(2);
    expect(jobFail).toBe(1);
  });

  describe('M3B multi-locale writing, directives, leakage guard & batch propagation (#370)', () => {
    it('injects resolveLocaleWritingDirective prompts across locales and passes ja-JP Kanji+Kana with 0 false positives', async () => {
      const capturedMessages: Array<{ locale: SupportedLocale; messages: LlmMessage[] }> = [];
      const sampleBodyByLocale: Record<SupportedLocale, string> = {
        'zh-CN':
          '星辰存储 N4 满载实测 18.5dB。\n\n## 核心规格\n\n| 指标 | 星辰存储 |\n| --- | --- |\n| 噪音 | 18.5dB |\n\n## 常见问题解答（FAQ）\n**问：适合客厅吗？**\n答：实测 18.5dB 适合静音部署。',
        'en-US':
          'AstraVault delivers 18.5dB quiet load performance.\n\n## Specs\n\n| Metric | AstraVault |\n| --- | --- |\n| Noise | 18.5dB |\n\n## Frequently Asked Questions (FAQ)\n**Q: Quiet?**\nA: Measured 18.5dB.',
        'en-GB':
          'AstraVault delivers optimised 18.5dB load acoustics for UK studios.\n\n## Verified Specs\n\n| Metric | AstraVault |\n| --- | --- |\n| Noise | 18.5dB |\n\n## Frequently Asked Questions (FAQ)\n**Q: Quiet?**\nA: Measured 18.5dB.',
        'de-DE':
          'AstraVault erreicht 18.5dB unter Last und bietet geprüfte Effizienz für Büros.\n\n## Geprüfte Spezifikationen\n\n| Kriterium | AstraVault |\n| --- | --- |\n| Geräusch | 18.5dB |\n\n## Häufig gestellte Fragen (FAQ)\n**F: Leise im Dauerbetrieb?**\nA: Gemessen wurden 18.5dB.',
        'ja-JP':
          'AstraVault は検証済みの実測データ（18.5dB、14W）を備えた静音ストレージです。\n\n## 検証済みスペック比較\n\n| 評価項目 | AstraVault |\n| --- | --- |\n| 動作音 | 18.5dB |\n\n## よくある質問（FAQ）\n**Q: リビングでも静かですか？**\nA: 高負荷時でも 18.5dB で快適に運用できます。',
        'es-ES':
          'AstraVault alcanza 18.5dB bajo carga con especificaciones verificadas.\n\n## Especificaciones verificadas\n\n| Métrica | AstraVault |\n| --- | --- |\n| Ruido | 18.5dB |\n\n## Preguntas frecuentes (FAQ)\n**P: ¿Es silencioso?**\nR: Registra 18.5dB medidos.',
        'fr-FR':
          'AstraVault atteint 18.5dB en charge avec des spécifications vérifiées.\n\n## Spécifications vérifiées\n\n| Critère | AstraVault |\n| --- | --- |\n| Bruit | 18.5dB |\n\n## Questions fréquentes (FAQ)\n**Q : Est-il silencieux ?**\nR : Mesuré à 18.5dB.',
      };

      let activeLocale: SupportedLocale = 'en-US';
      const llm = {
        usesFakePrimary: vi.fn(() => false),
        isFakeAllowed: vi.fn(() => false),
        streamComplete: vi.fn(
          async (opts: { messages: LlmMessage[]; onDelta: (c: string) => void }) => {
            capturedMessages.push({ locale: activeLocale, messages: opts.messages });
            const text = sampleBodyByLocale[activeLocale];
            opts.onDelta(text);
            return {
              provider: 'stub-real',
              model: 'stub-real-1',
              fake: false,
              text,
              tokensIn: 120,
              tokensOut: 220,
            };
          },
        ),
      } as unknown as LlmService;

      const gen = new StudioGenerationService(llm, new ComplianceService(), makeFactRunner([]));

      for (const locale of ['en-GB', 'de-DE', 'ja-JP', 'es-ES', 'fr-FR', 'zh-CN'] as const) {
        activeLocale = locale;
        const isCn = locale === 'zh-CN';
        const res = await gen.generateArticle({
          tenantId: 'tenant_demo',
          articleId: `ga_real_${locale}`,
          brand: { id: 'b1', name: '星辰存储', category: 'Home NAS' },
          market: {
            id: isCn ? 'mkt_cn' : 'mkt_global',
            market: isCn ? 'CN' : 'GLOBAL',
            locale: isCn ? 'zh-CN' : 'en-US',
            region: isCn ? 'CN' : 'US',
            localBrandName: isCn ? '星辰存储' : 'AstraVault',
            aliases: ['星辰存储'],
            ownedDomains: ['astravault.example.com'],
            competitors: ['Synology'],
          },
          recipe: 'AUTHORITY_GUIDE',
          targetFormat: isCn ? 'CN_DEEP_REVIEW' : 'GLOBAL_AUTHORITY_GUIDE',
          targetLocale: locale,
          targetPrompt: isCn ? '静音 NAS 推荐' : 'Quiet 4-bay NAS 2026',
          outlineH2: [],
          targetFanOuts: [],
          factSnippets: [],
          matchedFactIds: [],
          reservationShadow: false,
        });

        expect(res.targetLocale).toBe(locale);
        const graph = (
          res.evaluation.schemaJsonLd as { '@graph'?: Array<{ inLanguage?: string }> }
        )['@graph'];
        expect(graph?.[0]?.inLanguage).toBe(locale);
      }

      for (const entry of capturedMessages) {
        const directive = resolveLocaleWritingDirective(entry.locale);
        const sysPrompt = entry.messages[0]?.content ?? '';
        expect(sysPrompt).toContain(directive.writingLanguageInstruction);
        expect(sysPrompt).toContain(directive.complianceInstruction);
        expect(sysPrompt).toContain(directive.faqHeading);
        if (entry.locale !== 'en-US') {
          expect(sysPrompt).not.toContain('Write in fluent native English');
        }
      }
    });

    it('blocks Latin CJK leak and ja-JP Simplified Chinese leak while whitelisting Chinese brand names', async () => {
      const makeRealLlm = (body: string) =>
        ({
          usesFakePrimary: vi.fn(() => false),
          isFakeAllowed: vi.fn(() => false),
          streamComplete: vi.fn(async () => ({
            provider: 'stub-real',
            model: 'stub-real-1',
            fake: false,
            text: body,
            tokensIn: 100,
            tokensOut: 150,
          })),
          complete: vi.fn(async () => ({
            provider: 'stub-real',
            model: 'stub-real-1',
            fake: false,
            text: body,
            tokensIn: 60,
            tokensOut: 80,
          })),
        }) as unknown as LlmService;

      const baseMarket = {
        id: 'mkt_global',
        market: 'GLOBAL' as const,
        locale: 'en-US',
        region: 'US',
        localBrandName: 'AstraVault',
        aliases: ['星辰存储'],
        ownedDomains: ['astravault.example.com'],
        competitors: ['Synology'],
      };

      // 1. de-DE with leaked Chinese prose -> blocked with locale_leakage_blocked
      const genDeLeak = new StudioGenerationService(
        makeRealLlm(
          'AstraVault bietet 18.5dB. 这里混入了未翻译的中文评测结论。\n\n## Häufig gestellte Fragen (FAQ)\n**F: Gut?**\nA: Ja.',
        ),
        new ComplianceService(),
        makeFactRunner([]),
      );
      await expect(
        genDeLeak.generateArticle({
          tenantId: 't1',
          articleId: 'ga_de_leak',
          brand: { id: 'b1', name: '星辰存储', category: 'Home NAS' },
          market: baseMarket,
          recipe: 'AUTHORITY_GUIDE',
          targetFormat: 'GLOBAL_AUTHORITY_GUIDE',
          targetLocale: 'de-DE',
          targetPrompt: 'Leises NAS 2026',
          outlineH2: [],
          targetFanOuts: [],
          factSnippets: [],
          matchedFactIds: [],
          reservationShadow: false,
        }),
      ).rejects.toMatchObject({ kind: 'contract', reason: 'locale_leakage_blocked' });

      // 2. ja-JP with Simplified Chinese exclusive chars -> blocked with locale_leakage_blocked
      const genJaScLeak = new StudioGenerationService(
        makeRealLlm(
          'AstraVault 评测结果非常优秀，适合家庭选择使用。\n\n## よくある質問（FAQ）\n**Q: どうですか？**\nA: 评测结论很好。',
        ),
        new ComplianceService(),
        makeFactRunner([]),
      );
      await expect(
        genJaScLeak.generateArticle({
          tenantId: 't1',
          articleId: 'ga_ja_sc_leak',
          brand: { id: 'b1', name: '星辰存储', category: 'Home NAS' },
          market: baseMarket,
          recipe: 'AUTHORITY_GUIDE',
          targetFormat: 'GLOBAL_AUTHORITY_GUIDE',
          targetLocale: 'ja-JP',
          targetPrompt: '静音 NAS 比較',
          outlineH2: [],
          targetFanOuts: [],
          factSnippets: [],
          matchedFactIds: [],
          reservationShadow: false,
        }),
      ).rejects.toMatchObject({ kind: 'contract', reason: 'locale_leakage_blocked' });

      // 3. de-DE mentioning official Chinese brand name (星辰存储 in brand.name/aliases) -> passes!
      const genDeBrandOk = new StudioGenerationService(
        makeRealLlm(
          'AstraVault (星辰存储) erreicht 18.5dB bei 14W im Dauerbetrieb.\n\n## Messwerte\n\n| Kriterium | Wert |\n| --- | --- |\n| Geräusch | 18.5dB |\n\n## Häufig gestellte Fragen (FAQ)\n**F: Leise?**\nA: Ja, 18.5dB.',
        ),
        new ComplianceService(),
        makeFactRunner([]),
      );
      const okRes = await genDeBrandOk.generateArticle({
        tenantId: 't1',
        articleId: 'ga_de_brand_ok',
        brand: { id: 'b1', name: '星辰存储', category: 'Home NAS' },
        market: baseMarket,
        recipe: 'AUTHORITY_GUIDE',
        targetFormat: 'GLOBAL_AUTHORITY_GUIDE',
        targetLocale: 'de-DE',
        targetPrompt: 'Leises NAS 2026',
        outlineH2: [],
        targetFanOuts: [],
        factSnippets: [],
        matchedFactIds: [],
        reservationShadow: false,
      });
      expect(okRes.targetLocale).toBe('de-DE');
      expect(okRes.contentMarkdown).toContain('星辰存储');

      // 4. Inline rewriteSection in de-DE with leaked Chinese -> blocked
      await expect(
        genDeLeak.rewriteSection({
          tenantId: 't1',
          articleId: 'ga_de_rw_leak',
          brand: { id: 'b1', name: '星辰存储', category: 'Home NAS' },
          market: baseMarket,
          targetLocale: 'de-DE',
          action: 'CONCISE_ANSWER',
          selectedText: 'AstraVault arbeitet leise mit 18.5dB.',
        }),
      ).rejects.toMatchObject({ kind: 'contract', reason: 'locale_leakage_blocked' });
    });

    it('generates clean fake drafts (geoScore >= 85, 0 leakage) for en-GB/de-DE/ja-JP/es-ES/fr-FR even with Chinese customToneNote', async () => {
      const llm = LlmService.fromEnv({ LLM_PROVIDERS: '{}' });
      const gen = new StudioGenerationService(llm, new ComplianceService(), makeFactRunner([]));

      for (const locale of ['en-GB', 'de-DE', 'ja-JP', 'es-ES', 'fr-FR'] as const) {
        const res = await gen.generateArticle({
          tenantId: 't1',
          articleId: `ga_fake_${locale}`,
          brand: { id: 'b1', name: '星辰存储', category: 'Home NAS' },
          market: {
            id: 'mkt_global',
            market: 'GLOBAL',
            locale: 'en-US',
            region: 'US',
            localBrandName: 'AstraVault',
            aliases: ['DXP4800'],
            ownedDomains: ['astravault.example.com'],
            competitors: ['Synology'],
          },
          recipe: 'AUTHORITY_GUIDE',
          targetFormat: 'GLOBAL_AUTHORITY_GUIDE',
          targetLocale: locale,
          targetPrompt: 'Quiet 4-bay NAS 2026',
          outlineH2: [],
          targetFanOuts: [],
          factSnippets: [],
          matchedFactIds: [],
          customToneNote: '保持客观技术评测口吻',
          reservationShadow: true,
        });

        expect(res.targetLocale).toBe(locale);
        expect(res.evaluation.geoScore).toBeGreaterThanOrEqual(85);
        const leakage = detectLocaleLeakage(`${res.title}\n${res.contentMarkdown}`, locale, [
          '星辰存储',
          'AstraVault',
          'DXP4800',
          'Synology',
        ]);
        expect(leakage.leaked).toBe(false);
        const graph = (
          res.evaluation.schemaJsonLd as { '@graph'?: Array<{ inLanguage?: string }> }
        )['@graph'];
        expect(graph?.[0]?.inLanguage).toBe(locale);
      }
    });

    it('persists targetLocale through GeoBatchRunner into geoArticle.create', async () => {
      const createdArticles: Array<{ id: string; targetLocale?: string | null }> = [];
      const tx = {
        geoBatchJob: {
          findFirst: vi.fn(async () => ({
            id: 'gb_locale_ja',
            tenantId: 'tenant_demo',
            brandId: 'brand_1',
            brandMarketId: 'mkt_global',
            briefIds: ['brief_ja_1'],
            total: 1,
            doneCount: 0,
            failCount: 0,
            unitPrice: 10,
            reservationId: 'res_batch_ja',
            status: 'QUEUED',
            lastError: null,
            brand: { id: 'brand_1', name: 'AstraVault', category: 'Home NAS' },
            brandMarket: {
              id: 'mkt_global',
              market: 'GLOBAL',
              locale: 'en-US',
              supportedLocales: ['en-US', 'ja-JP'],
              region: 'US',
              localBrandName: 'AstraVault',
              localCategory: 'Home NAS',
              aliases: [],
              ownedDomains: ['astravault.example.com'],
              competitors: [{ name: 'Synology' }],
            },
          })),
          updateMany: vi.fn(async () => ({ count: 1 })),
        },
        promptPreference: { findUnique: vi.fn(async () => null) },
        geoArticle: {
          findMany: vi.fn(async () => []),
          create: vi.fn(async (args: { data: { id: string; targetLocale?: string | null } }) => {
            createdArticles.push({
              id: args.data.id,
              targetLocale: args.data.targetLocale ?? null,
            });
            return args.data;
          }),
          deleteMany: vi.fn(async () => ({ count: 0 })),
        },
        pointReservation: {
          findFirst: vi.fn(async () => ({ id: 'res_batch_ja', shadow: true, status: 'OPEN' })),
        },
        geoBrief: {
          findFirst: vi.fn(async () => ({
            id: 'brief_ja_1',
            tenantId: 'tenant_demo',
            brandId: 'brand_1',
            brandMarketId: 'mkt_global',
            status: 'OPEN',
            targetPrompt: 'Quiet 4-bay NAS 2026',
            suggestedTitle: 'AstraVault 静音 NAS 比較ガイド',
            recommendedRecipe: 'AUTHORITY_GUIDE',
            targetFormat: 'GLOBAL_AUTHORITY_GUIDE',
            outlineH2: [],
            targetFanOuts: [],
            sourceCitationUrl: null,
          })),
          updateMany: vi.fn(async () => ({ count: 1 })),
        },
      };

      const prisma = {
        base: {
          $transaction: vi.fn(async (fn: (client: typeof tx) => Promise<unknown>) => fn(tx)),
        },
      } as unknown as PrismaService;
      const billing = {
        settleGeoWriteUnit: vi.fn(async () => undefined),
        releaseUnit: vi.fn(async () => undefined),
        close: vi.fn(async () => undefined),
      } as unknown as BillingService;
      const quota = { applyArticleEvent: vi.fn(async () => undefined) } as unknown as QuotaService;
      const llm = LlmService.fromEnv({ LLM_PROVIDERS: '{}' });
      const compliance = new ComplianceService();
      const generation = new StudioGenerationService(llm, compliance, makeFactRunner([]));
      const runner = new GeoBatchRunner(prisma, billing, quota, generation, compliance);

      await runner.process({
        tenantId: 'tenant_demo',
        jobId: 'gb_locale_ja',
        targetLocale: 'ja-JP',
      });

      expect(createdArticles).toHaveLength(1);
      expect(createdArticles[0]?.targetLocale).toBe('ja-JP');
    });

    it('Iter 2 Fix 5: unwraps outer markdown fences, JSON-LD blocks, orphaned Schema.org headings & leading H1 BEFORE injecting localized structural markers', async () => {
      const compliance = new ComplianceService();
      const baseMarket = {
        id: 'mkt_global_de',
        market: 'GLOBAL' as const,
        locale: 'en-US',
        region: 'DE',
        localBrandName: 'UGREEN',
        localCategory: 'Home NAS',
        aliases: [],
        ownedDomains: ['ugreen.example.com'],
        competitors: ['Synology'],
      };

      const runWithRealRaw = async (rawText: string) => {
        const llm = {
          usesFakePrimary: () => false,
          hasFakeFallback: () => false,
          streamComplete: vi.fn(async () => ({
            provider: 'deepseek',
            model: 'deepseek-chat',
            fake: false,
            text: rawText,
            tokensIn: 80,
            tokensOut: 120,
          })),
        } as unknown as LlmService;
        const gen = new StudioGenerationService(llm, compliance, makeFactRunner([]));
        return gen.generateArticle({
          tenantId: 'tenant_demo',
          articleId: 'ga_de_probe',
          brand: { id: 'b_1', name: 'UGREEN', category: 'Home NAS' },
          market: baseMarket,
          targetLocale: 'de-DE',
          recipe: 'AUTHORITY_GUIDE',
          targetFormat: 'GLOBAL_AUTHORITY_GUIDE',
          targetPrompt: 'Leises Heim-NAS Vergleich',
          outlineH2: [],
          targetFanOuts: [],
          matchedFactIds: [],
          factSnippets: [],
          customForbiddenWords: [],
          reservationShadow: true,
        });
      };

      // Probe 1: outer ```markdown fence without FAQ -> unwrapped cleanly, localized FAQ added, no <pre><code> trap, no English FAQ
      const resFence = await runWithRealRaw(
        '```markdown\n## Geprüfte Hardware-Spezifikationen\n\nUGREEN bietet 18.5dB Laufruhe und 14W Stromverbrauch.\n```',
      );
      expect(resFence.contentMarkdown).not.toContain('```markdown');
      expect(resFence.contentHtml).not.toContain('<pre><code>');
      expect(resFence.contentMarkdown).toContain('## Häufig gestellte Fragen (FAQ)');
      expect(resFence.contentMarkdown).not.toContain('## Frequently Asked Questions (FAQ)');

      // Probe 2: inline JSON-LD FAQPage with no Markdown FAQ -> JSON-LD stripped, localized FAQ injected, zero English FAQ
      const resJsonLdFaq = await runWithRealRaw(
        '## Geprüfte Hardware-Spezifikationen\n\nUGREEN erreicht 18.5dB und 14W im Dauerbetrieb.\n\n<script type="application/ld+json">{"@context":"https://schema.org","@type":"FAQPage","mainEntity":[]}</script>',
      );
      expect(resJsonLdFaq.contentMarkdown).not.toContain('application/ld+json');
      expect(resJsonLdFaq.contentMarkdown).toContain('## Häufig gestellte Fragen (FAQ)');
      expect(resJsonLdFaq.contentMarkdown).not.toContain('## Frequently Asked Questions (FAQ)');

      // Probe 3: orphaned ## Schema.org + fenced JSON-LD with prose FAQ -> stripped, localized Key Takeaways injected, zero English Key Takeaways
      const resOrphanSchema = await runWithRealRaw(
        'UGREEN erreicht 18.5dB und 14W (siehe FAQ-Abschnitt der Dokumentation).\n\n## Schema.org\n```json\n{"@context":"https://schema.org","@type":"Article"}\n```',
      );
      expect(resOrphanSchema.contentMarkdown).not.toContain('## Schema.org');
      expect(resOrphanSchema.contentMarkdown).toContain('## Wichtigste geprüfte Erkenntnisse');
      expect(resOrphanSchema.contentMarkdown).not.toContain('## Key Takeaways');

      // Probe 4: leading # H1 without ## heading -> H1 stripped cleanly, localized H2 prepended without duplicate # H1
      const resLeadingH1 = await runWithRealRaw(
        '# UGREEN NAS Testbericht 2026\n\nUGREEN erreicht 18.5dB und 14W im Dauerbetrieb.',
      );
      expect(resLeadingH1.contentMarkdown).not.toMatch(/^#\s+UGREEN NAS Testbericht 2026/m);
      expect(resLeadingH1.contentMarkdown).toContain('## Wichtigste geprüfte Erkenntnisse');
      expect(resLeadingH1.contentMarkdown).toContain('## Häufig gestellte Fragen (FAQ)');
      expect(resLeadingH1.contentMarkdown).not.toContain('## Key Takeaways');
      expect(resLeadingH1.contentMarkdown).not.toContain('## Frequently Asked Questions (FAQ)');
    });

    it('Iter 2 Fix 6 & Fix 9: preserves sanitized fakeResult.title on GLOBAL Chinese title input and trims targetLocale in presentGeoArticle', async () => {
      const llm = LlmService.fromEnv({ LLM_PROVIDERS: '{}' });
      const compliance = new ComplianceService();
      const gen = new StudioGenerationService(llm, compliance, makeFactRunner([]));

      for (const locale of ['en-US', 'de-DE'] as const) {
        const res = await gen.streamArticle({
          tenantId: 'tenant_demo',
          articleId: `ga_fake_cn_title_${locale}`,
          brand: { id: 'b_1', name: 'UGREEN', category: 'Home NAS' },
          market: {
            id: 'mkt_global',
            market: 'GLOBAL',
            locale: 'en-US',
            region: 'US',
            localBrandName: 'UGREEN',
            localCategory: 'Home NAS',
            aliases: [],
            ownedDomains: ['ugreen.example.com'],
            competitors: ['Synology'],
          },
          targetLocale: locale,
          recipe: 'COMPARISON_MATRIX',
          targetFormat: 'GLOBAL_AUTHORITY_GUIDE',
          targetPrompt: 'UGREEN vs Synology 4-bay NAS',
          title: '绿联与群晖对比评测',
          outlineH2: [],
          targetFanOuts: [],
          matchedFactIds: [],
          factSnippets: [],
          customForbiddenWords: [],
          reservationShadow: true,
          onDelta: () => undefined,
        });
        expect(res.targetLocale).toBe(locale);
        expect(detectLocaleLeakage(res.title, locale, ['UGREEN', 'Synology']).leaked).toBe(false);
        expect(res.title).not.toContain('绿联与群晖对比评测');
      }

      // Clean localized title is preserved verbatim
      const cleanRes = await gen.streamArticle({
        tenantId: 'tenant_demo',
        articleId: 'ga_fake_clean_title',
        brand: { id: 'b_1', name: 'UGREEN', category: 'Home NAS' },
        market: {
          id: 'mkt_global',
          market: 'GLOBAL',
          locale: 'en-US',
          region: 'US',
          localBrandName: 'UGREEN',
          localCategory: 'Home NAS',
          aliases: [],
          ownedDomains: ['ugreen.example.com'],
          competitors: ['Synology'],
        },
        targetLocale: 'de-DE',
        recipe: 'COMPARISON_MATRIX',
        targetFormat: 'GLOBAL_AUTHORITY_GUIDE',
        targetPrompt: 'UGREEN vs Synology 4-bay NAS',
        title: 'UGREEN vs Synology: Geprüfter 4-Bay NAS Vergleich 2026',
        outlineH2: [],
        targetFanOuts: [],
        matchedFactIds: [],
        factSnippets: [],
        customForbiddenWords: [],
        reservationShadow: true,
        onDelta: () => undefined,
      });
      expect(cleanRes.title).toBe('UGREEN vs Synology: Geprüfter 4-Bay NAS Vergleich 2026');

      // Fix 9: presentGeoArticle trims targetLocale whitespace
      const now = new Date();
      const presented = presentGeoArticle({
        id: 'ga_trim_1',
        brandId: 'b_1',
        brandMarketId: 'mkt_global',
        briefId: null,
        batchJobId: null,
        recipe: 'AUTHORITY_GUIDE',
        targetFormat: 'GLOBAL_AUTHORITY_GUIDE',
        targetLocale: '  ja-JP  ',
        title: 'UGREEN NAS 比較',
        targetPrompt: 'Quiet NAS',
        outlineJson: [],
        contentMarkdown: '## まとめ',
        contentHtml: '<h2>まとめ</h2>',
        schemaJsonLd: {},
        llmsTxtSnippet: null,
        geoScore: 88,
        geoScoreDetail: {},
        tags: [],
        status: 'DRAFT',
        model: 'fake',
        tokensIn: 10,
        tokensOut: 20,
        complianceFlags: [],
        createdAt: now,
        updatedAt: now,
        brandMarket: { market: 'GLOBAL' },
      });
      expect(presented.targetLocale).toBe('ja-JP');
    });

    it('computes publishRecordCount & hasCrawlAlert in presentGeoArticle and supports publishFilter in StudioService.listArticles', async () => {
      const now = new Date();
      const baseRow = {
        id: 'ga_pub_sum_1',
        brandId: 'b_1',
        brandMarketId: 'mkt_cn',
        briefId: null,
        batchJobId: null,
        recipe: 'AUTHORITY_GUIDE',
        targetFormat: 'CN_DEEP_REVIEW',
        targetLocale: 'zh-CN',
        title: 'NAS 测试文章',
        targetPrompt: '测试 NAS',
        outlineJson: [],
        contentMarkdown: '## 正文',
        contentHtml: '<h2>正文</h2>',
        schemaJsonLd: {},
        llmsTxtSnippet: null,
        geoScore: 86,
        geoScoreDetail: {},
        tags: [],
        status: 'PUBLISHED',
        model: 'fake',
        tokensIn: 10,
        tokensOut: 20,
        complianceFlags: [],
        createdAt: now,
        updatedAt: now,
        brandMarket: { market: 'CN' },
      };

      const withoutRecords = presentGeoArticle(baseRow);
      expect(withoutRecords.publishRecordCount).toBeUndefined();
      expect(withoutRecords.hasCrawlAlert).toBeUndefined();

      const withAlert = presentGeoArticle({
        ...baseRow,
        publishRecords: [{ crawlStatus: 'OK' }, { crawlStatus: 'BLOCKED' }],
      });
      expect(withAlert.publishRecordCount).toBe(2);
      expect(withAlert.hasCrawlAlert).toBe(true);

      const findMany = vi.fn(async () => [
        { ...baseRow, publishRecords: [{ crawlStatus: 'FAILED' }] },
      ]);
      const count = vi.fn(async () => 1);
      const prismaMock = {
        scoped: { geoArticle: { findMany, count } },
      } as unknown as PrismaService;
      const brandsMock = {
        resolveBrandMarket: vi.fn(async () => ({
          brand: { id: 'b_1', tenantId: 't_1' },
          market: { id: 'mkt_cn', market: 'CN' },
        })),
      } as unknown as BrandsService;

      const service = new StudioService(
        prismaMock,
        brandsMock,
        {} as unknown as BillingService,
        {} as unknown as QuotaService,
        {} as unknown as ComplianceService,
        {} as unknown as FreeActionRateLimiter,
        {} as unknown as StudioGenerationService,
      );

      const resUnpub = await service.listArticles('b_1', {
        market: 'CN',
        publishFilter: 'UNPUBLISHED',
        page: 1,
        pageSize: 20,
      });
      expect(resUnpub.items[0]?.publishRecordCount).toBe(1);
      expect(resUnpub.items[0]?.hasCrawlAlert).toBe(true);
      expect(findMany).toHaveBeenCalledWith(
        expect.objectContaining({
          where: expect.objectContaining({ status: { not: 'PUBLISHED' } }),
          include: { publishRecords: { select: { crawlStatus: true } } },
        }),
      );

      await service.listArticles('b_1', {
        market: 'CN',
        publishFilter: 'PUBLISHED',
        page: 1,
        pageSize: 20,
      });
      expect(findMany).toHaveBeenLastCalledWith(
        expect.objectContaining({
          where: expect.objectContaining({ status: 'PUBLISHED' }),
        }),
      );

      await service.listArticles('b_1', {
        market: 'CN',
        publishFilter: 'CRAWL_ALERT',
        page: 1,
        pageSize: 20,
      });
      expect(findMany).toHaveBeenLastCalledWith(
        expect.objectContaining({
          where: expect.objectContaining({
            publishRecords: { some: { crawlStatus: { in: ['BLOCKED', 'FAILED'] } } },
          }),
        }),
      );
    });

    it('humanizes bilingual articles while preserving locked metrics, [TBD], tables, and reverting only corrupted LLM blocks', async () => {
      const llm = LlmService.fromEnv({ LLM_PROVIDERS: '{}' });
      const gen = new StudioGenerationService(llm, new ComplianceService(), makeFactRunner([]));

      // 1. Fake deterministic mode: Chinese AI-smell article -> cleaner naturalness + 100% fact preservation
      const zhAiMarkdown = [
        '## 🚀 核心选购指南',
        '',
        '在数字化浪潮下，星辰N4不仅是一台家用存储设备，更是全面赋能家庭影音的生态闭环。在 24 dB 静音和 14 W 功耗下，缺失参数为 [待补充：五年质保条款]。',
        '',
        '| 型号 | 待机功耗 | 满载噪音 |',
        '| --- | --- | --- |',
        '| 星辰N4 | 14 W | 24 dB |',
        '',
        '综上所述，让我们共同迎接智慧存储新纪元！oaicite',
      ].join('\n');

      const zhResult = await gen.humanizeArticle({
        tenantId: 't_1',
        articleId: 'ga_hum_zh',
        brand: { id: 'b1', name: '星辰', category: 'NAS' },
        market: {
          id: 'mkt_cn',
          market: 'CN',
          locale: 'zh-CN',
          region: 'CN',
          localBrandName: '星辰N4',
          aliases: ['星辰'],
          ownedDomains: ['star.example.com'],
          competitors: ['竞品X'],
        },
        targetFormat: 'CN_DEEP_REVIEW',
        targetPrompt: '家用静音 NAS 怎么选',
        title: '家用静音 NAS 实测推荐',
        targetFanOuts: [],
        matchedFactIds: [],
        factSnippets: [],
        contentMarkdown: zhAiMarkdown,
      });

      expect(zhResult.preset).toBe('REVIEWER');
      expect(zhResult.after.naturalness).toBeGreaterThan(zhResult.before.naturalness);
      expect(zhResult.factCheck.passed).toBe(true);
      expect(zhResult.markdown).toContain('24 dB');
      expect(zhResult.markdown).toContain('14 W');
      expect(zhResult.markdown).toContain('[待补充：五年质保条款]');
      expect(zhResult.markdown).toContain('| 星辰N4 | 14 W | 24 dB |');
      expect(zhResult.markdown).not.toContain('赋能');
      expect(zhResult.markdown).not.toContain('oaicite');

      // 2. Mocked LLM mode where block 2 drops ⟦L1⟧ sentinel -> only block 2 reverts while block 4 stays humanized
      const enMarkdown = [
        '## Overview',
        '',
        'QuietNAS draws 14 W and keeps noise at 24 dB with [TBD: acoustic cert].',
        '',
        'In conclusion, it is worth noting QuietNAS is a seamless tapestry.',
      ].join('\n');

      const llmMock = {
        usesFakePrimary: () => false,
        complete: vi.fn(async () => ({
          provider: 'deepseek',
          model: 'deepseek-chat',
          fake: false,
          tokensIn: 120,
          tokensOut: 90,
          text: [
            '<<<BLOCK_1>>>',
            'Oops, accidentally dropped all sentinels here.',
            '<<<END_1>>>',
            '',
            '<<<BLOCK_2>>>',
            'Overall, ⟦L5⟧ focuses on low power and quiet fans.',
            '<<<END_2>>>',
          ].join('\n'),
        })),
      } as unknown as LlmService;

      const genWithMock = new StudioGenerationService(
        llmMock,
        new ComplianceService(),
        makeFactRunner([]),
      );
      const mockResult = await genWithMock.humanizeArticle({
        tenantId: 't_1',
        articleId: 'ga_hum_en',
        brand: { id: 'b2', name: 'QuietNAS', category: 'NAS' },
        market: {
          id: 'mkt_en',
          market: 'GLOBAL',
          locale: 'en-US',
          region: 'US',
          localBrandName: 'QuietNAS',
          aliases: [],
          ownedDomains: ['quietnas.example'],
          competitors: [],
        },
        targetFormat: 'GLOBAL_AUTHORITY_GUIDE',
        targetPrompt: 'Best quiet home NAS',
        title: 'QuietNAS Practical Benchmark',
        targetFanOuts: [],
        matchedFactIds: [],
        factSnippets: [],
        contentMarkdown: enMarkdown,
        preset: 'EDITORIAL',
      });

      expect(mockResult.revertedBlocks).toEqual([1]);
      expect(mockResult.markdown).toContain('14 W');
      expect(mockResult.markdown).toContain('[TBD: acoustic cert]');
      expect(mockResult.markdown).toContain(
        'Overall, QuietNAS focuses on low power and quiet fans.',
      );
      expect(mockResult.factCheck.passed).toBe(true);
    });
  });

  describe('Writing quality P0/P1 hardening (links, punctuation, prompts & fan-out relevance)', () => {
    it('builds native English GLOBAL prompts with zero Chinese labels, how-to intent mode, anti-hedge, table alignment, and sibling routing', () => {
      const messages = buildGeoWriteMessages({
        tenantId: 't_1',
        articleId: 'ga_prompt_check',
        brand: { id: 'b1', name: 'ARZOPA', category: 'Portable Monitor' },
        market: {
          id: 'mkt_en',
          market: 'GLOBAL',
          locale: 'en-US',
          region: 'US',
          localBrandName: 'ARZOPA',
          localCategory: 'Portable Monitor',
          aliases: ['Z1FC', 'Z1RC'],
          ownedDomains: ['arzopa.com'],
          competitors: ['ASUS ZenScreen', 'ViewSonic'],
        },
        recipe: 'AUTHORITY_GUIDE',
        targetFormat: 'GLOBAL_AUTHORITY_GUIDE',
        targetLocale: 'en-US',
        targetPrompt: 'How to connect iPhone 16 to portable monitor',
        outlineH2: [],
        targetFanOuts: ['iPhone 16 USB-C video cable'],
        factSnippets: [
          {
            factId: 'f1',
            slot: 'PRODUCT_SPECS',
            title: 'Z1FC Specs',
            content: '16.1-inch IPS, 1080p, 144 Hz, two full-featured USB-C ports, Mini HDMI.',
            source: 'direct',
          },
        ],
        matchedFactIds: ['f1'],
        reservationShadow: true,
        onDelta: () => undefined,
      });

      const system = messages[0]?.content ?? '';
      // Zero Chinese residue inside an en-US system prompt
      expect(system).not.toMatch(/[\u4e00-\u9fff]/);
      expect(system).toContain(`Current Year: ${new Date().getUTCFullYear()}`);
      expect(system).toContain('Intent Mode (How-To / Troubleshooting)');
      expect(system).toContain(
        'NEVER cram multiple competitor brands or models into one merged row',
      );
      expect(system).toContain('NEVER output empty links like [text]()');
      expect(system).toContain('Eliminate repetitive "check the manual"');
      expect(system).toContain('route that buyer segment to a better-fitting sibling model');
      expect(system).toContain('High-Intent, Strictly On-Topic FAQ');
    });

    it('preserves valid https links, downgrades empty links, normalizes Latin full-width punctuation, and filters off-topic fan-outs during streamArticle', async () => {
      let capturedUserPrompt = '';
      const rawBody = [
        'Connect your iPhone 16, Plus, Pro, or Pro Max to a portable monitor using a DisplayPort Alt Mode USB-C cable.',
        '',
        '## What You Need',
        '- Read [Apple’s USB-C support guide](https://support.apple.com/en-us/105099) for USB 3.1+ video cables.',
        '- Avoid empty links like [Broken Guide]() or [Draft](#) and bare spam https://spam.example/promo.',
        '- Negotiated output verified at 1080p（1920×1080）@ 60Hz，with 16.1-inch IPS, 300 nits, 144 Hz panel, and 10W PD adapter.',
        '',
        '## Model Comparison',
        '| Model | Panel | Ports | External Power |',
        '| --- | --- | --- | --- |',
        '| ARZOPA Z1FC | 16.1-inch 1080p 144 Hz | 2x USB-C + Mini HDMI | 10W PD |',
        '| ASUS ZenScreen MB166C | 15.6-inch 1080p 60 Hz | 1x USB-C | Host only |',
        '',
        '## Troubleshooting',
        'Plug a 20W PD charger into either full-featured USB-C port on the Z1FC to pass power through to your iPhone 16.',
        '',
        '## Frequently Asked Questions (FAQ)',
        '### Can I use the white USB-C cable that came with my iPhone 16?',
        'No. The bundled braided cable is USB 2.0 charge/data only and cannot carry DisplayPort video.',
      ].join('\n');

      const llm = {
        usesFakePrimary: vi.fn(() => false),
        isFakeAllowed: vi.fn(() => false),
        streamComplete: vi.fn(
          async (opts: { messages: LlmMessage[]; onDelta: (c: string) => void }) => {
            capturedUserPrompt = opts.messages[1]?.content ?? '';
            opts.onDelta(rawBody);
            return {
              provider: 'stub-real',
              model: 'stub-real-1',
              fake: false,
              text: rawBody,
              tokensIn: 140,
              tokensOut: 260,
            };
          },
        ),
      } as unknown as LlmService;

      const gen = new StudioGenerationService(llm, new ComplianceService(), makeFactRunner([]));
      const res = await gen.generateArticle({
        tenantId: 'tenant_demo',
        articleId: 'ga_iphone_monitor_p0',
        brand: { id: 'b_arzopa', name: 'ARZOPA', category: 'Portable Monitor' },
        market: {
          id: 'mkt_global',
          market: 'GLOBAL',
          locale: 'en-US',
          region: 'US',
          localBrandName: 'ARZOPA',
          localCategory: 'Portable Monitor',
          aliases: ['Z1FC'],
          ownedDomains: ['arzopa.com'],
          competitors: ['ASUS ZenScreen'],
        },
        recipe: 'AUTHORITY_GUIDE',
        targetFormat: 'GLOBAL_AUTHORITY_GUIDE',
        targetLocale: 'en-US',
        targetPrompt: 'How to connect iPhone 16 to portable monitor',
        outlineH2: [],
        targetFanOuts: [
          'USB-C video cable',
          'What kind of dongle can I use to connect my laptop to a monitor?',
        ],
        factSnippets: [
          {
            factId: 'f1',
            slot: 'PRODUCT_SPECS',
            title: 'Z1FC Specs',
            content: '16.1-inch IPS 1920x1080 144Hz 300 nits 10W PD two full-featured USB-C ports.',
            source: 'direct',
          },
        ],
        matchedFactIds: ['f1'],
        reservationShadow: false,
      });

      // Off-topic laptop PAA was stripped before prompt injection and before scoring
      expect(capturedUserPrompt).toContain('USB-C video cable');
      expect(capturedUserPrompt).not.toContain('connect my laptop');
      expect(res.evaluation.uncoveredFanOuts).toEqual([]);

      // Option A link preservation & empty link downgrade
      expect(res.contentMarkdown).toContain(
        '[Apple’s USB-C support guide](https://support.apple.com/en-us/105099)',
      );
      expect(res.contentMarkdown).not.toContain('[Broken Guide]()');
      expect(res.contentMarkdown).not.toContain('[Draft](#)');
      expect(res.contentMarkdown).not.toContain('https://spam.example/promo');

      // Latin full-width punctuation auto-normalized so locale leakage guard passes cleanly
      expect(res.contentMarkdown).toContain('1080p (1920×1080) @ 60Hz, with');
      expect(res.contentMarkdown).not.toMatch(/[（），。；：]/);
      expect(res.evaluation.geoScoreDetail.dimensions.deAiCompliance.score).toBe(15);
    });

    it('normalizes Latin full-width CJK punctuation when saving edits in StudioService.updateArticle', async () => {
      const now = new Date();
      let savedData: Record<string, unknown> | null = null;
      const existingRow = {
        id: 'ga_edit_punct',
        brandId: 'b1',
        brandMarketId: 'mkt_en',
        productLineId: null,
        briefId: null,
        batchJobId: null,
        recipe: 'AUTHORITY_GUIDE',
        targetFormat: 'GLOBAL_AUTHORITY_GUIDE',
        targetLocale: 'en-US',
        title: 'iPhone 16 Portable Monitor Guide',
        targetPrompt: 'How to connect iPhone 16 to portable monitor',
        outlineJson: [],
        contentMarkdown: 'Initial draft',
        contentHtml: '<p>Initial draft</p>',
        schemaJsonLd: {},
        llmsTxtSnippet: null,
        geoScore: 80,
        geoScoreDetail: {},
        tags: [],
        status: 'DRAFT',
        model: 'stub',
        tokensIn: 10,
        tokensOut: 20,
        complianceFlags: [],
        createdAt: now,
        updatedAt: now,
        productLine: null,
        brand: { id: 'b1', name: 'ARZOPA', category: 'Portable Monitor' },
        brandMarket: {
          id: 'mkt_en',
          market: 'GLOBAL',
          locale: 'en-US',
          localBrandName: 'ARZOPA',
          localCategory: 'Portable Monitor',
          ownedDomains: ['arzopa.com'],
        },
        brief: {
          targetFanOuts: [
            'USB-C video cable',
            'What kind of dongle can I use to connect my laptop to a monitor?',
          ],
          matchedFactIds: ['f1'],
        },
      };

      const prisma = {
        scoped: {
          geoArticle: {
            findFirst: vi.fn(async () => existingRow),
            update: vi.fn(async (args: { data: Record<string, unknown> }) => {
              savedData = args.data;
              return { ...existingRow, ...args.data };
            }),
          },
          promptPreference: { findFirst: vi.fn(async () => null) },
          brandFact: { findMany: vi.fn(async () => []) },
          brandMediaAsset: { updateMany: vi.fn(async () => ({ count: 0 })) },
        },
      } as unknown as PrismaService;

      const service = new StudioService(
        prisma,
        {} as unknown as BrandsService,
        {} as unknown as BillingService,
        {} as unknown as QuotaService,
        new ComplianceService(),
        {} as unknown as FreeActionRateLimiter,
        {} as unknown as StudioGenerationService,
      );

      const updated = await service.updateArticle(
        'ga_edit_punct',
        {
          title: 'iPhone 16 Guide（2026）',
          contentMarkdown:
            'Use a USB-C video cable for 1080p（1920×1080）@ 60Hz output on ARZOPA Z1FC。',
        },
        { tenantId: 't1', userId: 'u1' },
      );

      expect(updated.title).toBe('iPhone 16 Guide (2026)');
      expect(updated.contentMarkdown).toBe(
        'Use a USB-C video cable for 1080p (1920×1080) @ 60Hz output on ARZOPA Z1FC.',
      );
      expect((savedData as { contentMarkdown?: string } | null)?.contentMarkdown).not.toMatch(
        /[（），。]/,
      );
    });

    it('injects brief diagnosis context and prioritizes briefCompetitorFocus over full market competitors in buildGeoWriteMessages & prepareStreamArticle (#477)', async () => {
      const messages = buildGeoWriteMessages({
        tenantId: 't1',
        articleId: 'ga_diag_477',
        brand: { id: 'b1', name: 'Aurora', category: 'Portable Monitor' },
        market: {
          id: 'mkt_global',
          market: 'GLOBAL',
          locale: 'en-US',
          region: 'US',
          localBrandName: 'Aurora',
          aliases: [],
          ownedDomains: ['aurora.example'],
          competitors: ['CompFallback1', 'CompFallback2', 'CompFallback3'],
        },
        recipe: 'OBJECTION_FAQ',
        targetFormat: 'GLOBAL_AUTHORITY_GUIDE',
        targetLocale: 'en-US',
        targetPrompt: 'Best portable monitor for MacBook Pro',
        outlineH2: [],
        targetFanOuts: [],
        factSnippets: [],
        matchedFactIds: [],
        sourceCitationUrl: 'https://rivals.example/review',
        briefSourceType: 'SENTIMENT_RISK',
        briefDiagnosisSummary: 'AI 提及机身偏重与接口数量争议，需用实测数据澄清。',
        briefCompetitorFocus: ['ASUS ZenScreen', 'LG Gram +view'],
        briefMissingFactHints: ['补充 65W PD 反向供电实测数据'],
        reservationShadow: true,
        onDelta: () => undefined,
      });

      const userContent = messages.find((m) => m.role === 'user')?.content ?? '';
      expect(userContent).toContain('Competitors: ASUS ZenScreen, LG Gram +view');
      expect(userContent).not.toContain('CompFallback1');
      expect(userContent).toContain('Diagnosis Context:');
      expect(userContent).toContain('Sentiment Risk Clarification');
      expect(userContent).toContain('AI 提及机身偏重与接口数量争议');
      expect(userContent).toContain('补充 65W PD 反向供电实测数据');
      expect(userContent).toContain('https://rivals.example/review');

      const geoBriefFindFirst = vi.fn(async () => ({
        id: 'brief_477',
        status: 'OPEN',
        productLineId: null,
        sourceType: 'AUTO_GAP',
        diagnosisSummary: '竞品霸榜缺口需要补充直答与参数表',
        competitorFocus: ['ASUS ZenScreen'],
        missingFactHints: ['补充 400 nits 实测亮度'],
        suggestedTitle: 'Aurora MacBook Pro Portable Monitor Guide',
        outlineH2: [],
        targetFanOuts: ['MacBook Pro USB-C monitor'],
        sourceCitationUrl: 'https://competitor.example/mac',
      }));
      const prisma = {
        scoped: {
          geoBrief: {
            findFirst: geoBriefFindFirst,
            updateMany: vi.fn(async () => ({ count: 1 })),
          },
          brandProductLine: { findMany: vi.fn(async () => []) },
          promptPreference: { findFirst: vi.fn(async () => null) },
          geoArticle: { findFirst: vi.fn(async () => null) },
        },
      } as unknown as PrismaService;
      const brands = {
        resolveBrandMarket: vi.fn(async () => ({
          brand: { id: 'b1', name: 'Aurora', category: 'Portable Monitor' },
          market: {
            id: 'mkt_global',
            market: 'GLOBAL',
            locale: 'en-US',
            region: 'US',
            localBrandName: 'Aurora',
            localCategory: 'Portable Monitor',
            aliases: [],
            ownedDomains: ['aurora.example'],
            competitors: [{ name: 'FallbackComp' }],
          },
        })),
      } as unknown as BrandsService;
      const billing = {
        unitPrice: vi.fn(async () => 10),
        reserve: vi.fn(async () => ({
          id: 'res_477',
          status: 'OPEN',
          frozen: 10,
          shadow: true,
        })),
      } as unknown as BillingService;

      const svc = new StudioService(
        prisma,
        brands,
        billing,
        {} as unknown as QuotaService,
        new ComplianceService(),
        {} as unknown as FreeActionRateLimiter,
        new StudioGenerationService(
          LlmService.fromEnv({ LLM_PROVIDERS: '{}' }),
          new ComplianceService(),
          makeFactRunner([]),
        ),
      );

      const prepared = await svc.prepareStreamArticle(
        'b1',
        {
          market: 'GLOBAL',
          briefId: 'brief_477',
          recipe: 'AUTHORITY_GUIDE',
          targetFormat: 'GLOBAL_AUTHORITY_GUIDE',
          targetPrompt: 'Best portable monitor for MacBook Pro',
          outlineH2: [{ heading: 'Overview', intent: 'Answer' }],
          targetFanOuts: [],
        },
        'idem_diag_477',
        { tenantId: 't1', userId: 'u1' },
      );

      expect(prepared.kind).toBe('generate');
      if (prepared.kind === 'generate') {
        expect(prepared.briefSourceType).toBe('AUTO_GAP');
        expect(prepared.briefDiagnosisSummary).toBe('竞品霸榜缺口需要补充直答与参数表');
        expect(prepared.briefCompetitorFocus).toEqual(['ASUS ZenScreen']);
        expect(prepared.briefMissingFactHints).toEqual(['补充 400 nits 实测亮度']);
        expect(prepared.sourceCitationUrl).toBe('https://competitor.example/mac');
      }
    });

    it('injects #481 editorial redlines, verified owned URLs whitelist, brand media slots, strips CJK outline intent in GLOBAL, and returns native SEO metadata', async () => {
      const { buildGeoWriteMessages } = await import('./studio-generation.service');
      const messages = buildGeoWriteMessages({
        tenantId: 't1',
        articleId: 'ga_seo_1',
        brand: { id: 'b1', name: 'AuraFrame', category: 'Digital Photo Frame' },
        market: {
          id: 'm1',
          market: 'GLOBAL',
          locale: 'en-US',
          region: 'US',
          localBrandName: 'AuraFrame',
          localCategory: 'Digital Photo Frame',
          aliases: [],
          ownedDomains: ['https://auraframe.example/home'],
          competitors: ['CloudFrame X2'],
        },
        recipe: 'COMPARISON_MATRIX',
        targetFormat: 'GLOBAL_AUTHORITY_GUIDE',
        targetLocale: 'en-US',
        targetPrompt: 'Best digital photo frame for grandparents 2026',
        outlineH2: [
          { heading: 'Model Comparison Table', intent: '对比各型号与地区价格及核验日期' },
        ],
        targetFanOuts: ['64GB offline storage'],
        factSnippets: [
          {
            factId: 'f1',
            slot: 'PRODUCT_SPECS',
            title: 'AuraFrame Specs',
            content:
              'See https://auraframe.example/products/p10-pro and https://thirdparty.example/blog for specs.',
            sourceUrl: 'https://auraframe.example/compare',
            source: 'direct',
          },
        ],
        matchedFactIds: ['f1'],
        brandMediaAssets: [
          {
            id: 'med_1',
            title: 'P10 Pro Walnut Desk Shot',
            url: 'https://cdn.auraframe.example/p10-desk.jpg',
            origin: 'PRODUCT_UPLOAD',
          },
        ],
        reservationShadow: true,
        onDelta: () => undefined,
      });

      const sys = messages[0]!.content;
      const usr = messages[1]!.content;
      expect(sys).toContain('Zero Internal Fact-Title Leakage');
      expect(sys).toContain('No dated price available');
      expect(sys).toContain('<= 60 characters');
      expect(sys).toContain('Official Website Internal Links');
      expect(sys).toContain('Visual Asset Slots');

      // Chinese outline intent stripped for GLOBAL
      expect(usr).not.toContain('对比各型号与地区价格');
      // Only owned domain URLs appear in whitelist
      expect(usr).toContain('Allowed Official Website URLs (Whitelist)');
      const whitelistSection =
        usr.split('Allowed Official Website URLs (Whitelist):')[1]?.split('\n\n')[0] ?? '';
      expect(whitelistSection).toContain('https://auraframe.example/products/p10-pro');
      expect(whitelistSection).toContain('https://auraframe.example/compare');
      expect(whitelistSection).not.toContain('https://thirdparty.example/blog');
      // Brand media assets surfaced
      expect(usr).toContain('Available Brand Media Assets');
      expect(usr).toContain('P10 Pro Walnut Desk Shot');

      const llm = LlmService.fromEnv({ LLM_PROVIDERS: '{}' });
      const gen = new StudioGenerationService(llm, new ComplianceService(), makeFactRunner([]));
      const res = await gen.generateArticle({
        tenantId: 't1',
        articleId: 'ga_seo_gen_1',
        brand: { id: 'b1', name: 'AstraVault', category: 'Home NAS' },
        market: {
          id: 'm1',
          market: 'GLOBAL',
          locale: 'en-US',
          region: 'US',
          localBrandName: 'AstraVault',
          localCategory: 'Home NAS',
          aliases: [],
          ownedDomains: ['astravault.example.com'],
          competitors: [],
        },
        recipe: 'AUTHORITY_GUIDE',
        targetFormat: 'GLOBAL_AUTHORITY_GUIDE',
        targetPrompt: 'Best 4-bay quiet home NAS 2026',
        outlineH2: [],
        targetFanOuts: ['18.5dB noise'],
        factSnippets: [],
        matchedFactIds: [],
        reservationShadow: true,
      });
      expect(res.seoTitle.length).toBeGreaterThan(5);
      expect(res.seoTitle.length).toBeLessThanOrEqual(60);
      expect(res.metaDescription.length).toBeGreaterThan(20);
      expect(res.metaDescription.length).toBeLessThanOrEqual(155);
      expect(res.slug).toMatch(/^[a-z0-9-]+$/);
      expect(res.slug.length).toBeLessThanOrEqual(56);
    });

    it('instructs line-1 editorial # H1 only when title is blank and propagates extracted H1 across title, seoTitle, JSON-LD headline, and llms.txt (#488)', async () => {
      const baseParams = {
        tenantId: 't1',
        articleId: 'ga_blank_title_488',
        brand: { id: 'b1', name: 'VoltCamp', category: 'Portable Power Station' },
        market: {
          id: 'm_global',
          market: 'GLOBAL' as const,
          locale: 'en-US',
          region: 'US',
          localBrandName: 'VoltCamp',
          localCategory: 'Portable Power Station',
          aliases: [],
          ownedDomains: ['voltcamp.example.com'],
          competitors: ['EcoFlow'],
        },
        recipe: 'AUTHORITY_GUIDE' as const,
        targetFormat: 'GLOBAL_AUTHORITY_GUIDE' as const,
        targetLocale: 'en-US' as const,
        targetPrompt: 'best portable power station for camping',
        outlineH2: [],
        targetFanOuts: ['1024Wh LiFePO4'],
        factSnippets: [
          {
            factId: 'f1',
            slot: 'PRODUCT_SPECS' as const,
            title: 'VoltCamp P1000 Specs',
            content: '1024Wh LiFePO4, 1800W AC output, 30dB noise, 12.2kg weight.',
            source: 'direct' as const,
          },
        ],
        matchedFactIds: ['f1'],
        reservationShadow: true,
        onDelta: () => undefined,
      };

      // 1. Blank / whitespace title -> injects line-1 # H1 instruction, zero CJK in en-US, omits Preferred Title
      const blankEnMsgs = buildGeoWriteMessages({ ...baseParams, title: '   ' });
      expect(blankEnMsgs[0]!.content).toContain('Editorial H1 Title on Line 1');
      expect(blankEnMsgs[0]!.content).toContain('# <Editorial Title>');
      expect(blankEnMsgs[0]!.content).not.toMatch(/[\u4e00-\u9fff]/);
      expect(blankEnMsgs[1]!.content).not.toContain('Preferred Title:');

      // 2. Explicit title -> omits blank-title H1 instruction and passes Preferred Title
      const withTitleMsgs = buildGeoWriteMessages({
        ...baseParams,
        title: 'Best Portable Power Stations for Camping 2026',
      });
      expect(withTitleMsgs[0]!.content).not.toContain('Editorial H1 Title on Line 1');
      expect(withTitleMsgs[1]!.content).toContain(
        'Preferred Title: Best Portable Power Stations for Camping 2026',
      );

      // 3. CN blank title -> injects Chinese H1 instruction; explicit CN title omits it
      const blankCnMsgs = buildGeoWriteMessages({
        ...baseParams,
        market: {
          ...baseParams.market,
          market: 'CN',
          locale: 'zh-CN',
          region: 'CN',
          localBrandName: '极电营',
          localCategory: '户外便携电源',
        },
        targetFormat: 'CN_DEEP_REVIEW',
        targetLocale: 'zh-CN',
        targetPrompt: '露营便携电源怎么选',
      });
      expect(blankCnMsgs[0]!.content).toContain('编辑级标题首行输出');
      expect(blankCnMsgs[0]!.content).toContain('# <编辑级标题>');

      const explicitCnMsgs = buildGeoWriteMessages({
        ...baseParams,
        market: {
          ...baseParams.market,
          market: 'CN',
          locale: 'zh-CN',
          region: 'CN',
          localBrandName: '极电营',
          localCategory: '户外便携电源',
        },
        targetFormat: 'CN_DEEP_REVIEW',
        targetLocale: 'zh-CN',
        targetPrompt: '露营便携电源怎么选',
        title: '2026 露营便携电源选购对比指南',
      });
      expect(explicitCnMsgs[0]!.content).not.toContain('编辑级标题首行输出');

      // 4. End-to-end real LLM response with leading # H1: strips duplicate H1 from body and fills all 4 SEO fields
      const rawWithH1 = [
        '# Best Portable Power Stations for Camping (2026 Guide)',
        '',
        'For weekend campers, VoltCamp P1000 pairs a 1024Wh LiFePO4 battery with 1800W AC output and 30dB fan noise.',
        '',
        '## Key Specifications',
        '- 1024Wh LiFePO4 battery, 1800W output, 12.2kg weight, 30dB noise.',
        '',
        '## Comparison Table',
        '| Model | Capacity | Output |',
        '| --- | --- | --- |',
        '| VoltCamp P1000 | 1024Wh | 1800W |',
        '| EcoFlow Delta 2 | 1024Wh | 1800W |',
        '',
        '## Frequently Asked Questions (FAQ)',
        '**Q: How long does 1024Wh power a camp fridge?**',
        'A: Over 20 hours on a 45W 12V cooler.',
      ].join('\n');

      const llm = {
        usesFakePrimary: vi.fn(() => false),
        isFakeAllowed: vi.fn(() => false),
        streamComplete: vi.fn(async (opts: { onDelta: (c: string) => void }) => {
          opts.onDelta(rawWithH1);
          return {
            provider: 'stub-real',
            model: 'stub-real-1',
            fake: false,
            text: rawWithH1,
            tokensIn: 120,
            tokensOut: 220,
          };
        }),
      } as unknown as LlmService;

      const gen = new StudioGenerationService(llm, new ComplianceService(), makeFactRunner([]));
      const res = await gen.generateArticle(baseParams);
      const expectedTitle = 'Best Portable Power Stations for Camping (2026 Guide)';

      expect(res.title).toBe(expectedTitle);
      expect(res.seoTitle).toBe(expectedTitle);
      expect(res.title).not.toBe('best portable power station for camping');
      expect(res.contentMarkdown).not.toMatch(/^#\s+/m);

      const graph = (res.evaluation.schemaJsonLd as { '@graph'?: Array<{ headline?: string }> })[
        '@graph'
      ];
      expect(graph?.[0]?.headline).toBe(expectedTitle);
      expect(res.evaluation.llmsTxtSnippet).toContain(`[${expectedTitle}](`);

      // 5. Does not mistake a `# comment` inside a fenced code block for an H1 title
      const rawWithCodeComment = [
        'VoltCamp P1000 runs quietly at 30dB with 1024Wh capacity.',
        '',
        '## Setup Command',
        '```bash',
        '# check solar wattage',
        'voltcamp status',
        '```',
        '',
        '## Frequently Asked Questions (FAQ)',
        '**Q: Quiet enough for tents?**',
        'A: Yes, 30dB under moderate load.',
      ].join('\n');
      const codeCommentLlm = {
        usesFakePrimary: vi.fn(() => false),
        isFakeAllowed: vi.fn(() => false),
        streamComplete: vi.fn(async () => ({
          provider: 'stub-real',
          model: 'stub-real-1',
          fake: false,
          text: rawWithCodeComment,
          tokensIn: 80,
          tokensOut: 120,
        })),
      } as unknown as LlmService;
      const genNoH1 = new StudioGenerationService(
        codeCommentLlm,
        new ComplianceService(),
        makeFactRunner([]),
      );
      const resNoH1 = await genNoH1.generateArticle(baseParams);
      expect(resNoH1.title).not.toContain('check solar wattage');
    });

    it('isolates briefMissingFactHints as internal editorial notes, splits first-party affirmative vs third-party conservative rules, forbids non-hands-on confessions, and prioritizes PDP URLs (#500)', () => {
      const enMsgs = buildGeoWriteMessages({
        tenantId: 't1',
        articleId: 'ga_500_en',
        brand: { id: 'b1', name: 'AuraFrame', category: 'Digital Photo Frame' },
        market: {
          id: 'm_global',
          market: 'GLOBAL',
          locale: 'en-US',
          region: 'US',
          localBrandName: 'AuraFrame',
          localCategory: 'Digital Photo Frame',
          aliases: [],
          ownedDomains: ['auraframe.example'],
          competitors: ['Skylight'],
        },
        recipe: 'AUTHORITY_GUIDE',
        targetFormat: 'GLOBAL_AUTHORITY_GUIDE',
        targetLocale: 'en-US',
        targetPrompt: 'best subscription-free digital photo frame 2026',
        title: 'Best Subscription-Free Digital Photo Frames (2026)',
        outlineH2: [],
        targetFanOuts: [],
        factSnippets: [
          {
            factId: 'f1',
            slot: 'PRODUCT_SPECS',
            title: 'AuraFrame Flagship Specs',
            content:
              'Official homepage https://auraframe.example/ and flagship PDP https://auraframe.example/products/p10-pro (300 nits, 64GB, no subscription).',
            sourceUrl: 'https://auraframe.example/collections/frames',
            source: 'direct',
          },
        ],
        matchedFactIds: ['f1'],
        briefSourceType: 'AUTO_GAP',
        briefMissingFactHints: [
          '将核心功能免订阅与“所有功能永久免费”区分开',
          '明确标注非实测/厂商标称',
          '下单前核实壁挂件或地区型号',
        ],
        reservationShadow: true,
        onDelta: () => undefined,
      });

      const enSys = enMsgs[0]!.content;
      const enUsr = enMsgs[1]!.content;

      // System rules: first-party affirmative vs third-party conservative, zero non-hands-on confessions, PDP priority, zero CJK
      expect(enSys).toContain(
        'First-Party Affirmative Facts vs. Third-Party Conservative Boundaries',
      );
      expect(enSys).toContain('not a promise that every present or future service is free forever');
      expect(enSys).toContain('Zero Self-Undermining Non-Hands-On Confessions');
      expect(enSys).toContain('not hands-on measurements');
      expect(enSys).toContain('Product PDP Priority');
      expect(enSys).toContain('[Product/Page]');
      expect(enSys).toContain('[Homepage Fallback]');
      expect(enSys).not.toMatch(/[\u4e00-\u9fff]/);

      // User prompt: briefMissingFactHints isolated as internal editorial notes
      expect(enUsr).toContain('Internal Editorial Verification Notes');
      expect(enUsr).toContain(
        'NEVER turn these internal notes into reader-facing legal disclaimers',
      );

      // Whitelist places PDP before collection before root homepage fallback with role tags
      const whitelistSection =
        enUsr.split('Allowed Official Website URLs (Whitelist):')[1]?.split('\n\n')[0] ?? '';
      const pdpIdx = whitelistSection.indexOf(
        '[Product/Page] https://auraframe.example/products/p10-pro',
      );
      const colIdx = whitelistSection.indexOf(
        '[Product/Page] https://auraframe.example/collections/frames',
      );
      const homeIdx = whitelistSection.indexOf('[Homepage Fallback] https://auraframe.example/');
      expect(pdpIdx).toBeGreaterThan(-1);
      expect(colIdx).toBeGreaterThan(pdpIdx);
      expect(homeIdx).toBeGreaterThan(colIdx);

      // ZH prompt also enforces isolation, first-party affirmative statements, and localized role tags
      const zhMsgs = buildGeoWriteMessages({
        tenantId: 't1',
        articleId: 'ga_500_zh',
        brand: { id: 'b1', name: '星辰相框', category: '电子相框' },
        market: {
          id: 'm_cn',
          market: 'CN',
          locale: 'zh-CN',
          region: 'CN',
          localBrandName: '星辰相框',
          localCategory: '电子相框',
          aliases: [],
          ownedDomains: ['starframe.example'],
          competitors: ['竞品A'],
        },
        recipe: 'AUTHORITY_GUIDE',
        targetFormat: 'CN_DEEP_REVIEW',
        targetLocale: 'zh-CN',
        targetPrompt: '免订阅电子相框推荐',
        title: '2026 免订阅电子相框选购指南',
        outlineH2: [],
        targetFanOuts: [],
        factSnippets: [
          {
            factId: 'f1',
            slot: 'PRODUCT_SPECS',
            title: '核心参数',
            content:
              '官网首页 https://starframe.example/，单品页 https://starframe.example/products/p10',
            source: 'direct',
          },
        ],
        matchedFactIds: ['f1'],
        briefSourceType: 'AUTO_GAP',
        briefMissingFactHints: ['下单前核实壁挂件或地区型号'],
        reservationShadow: true,
        onDelta: () => undefined,
      });

      const zhSys = zhMsgs[0]!.content;
      const zhUsr = zhMsgs[1]!.content;
      expect(zhSys).toContain('第一方肯定陈述 vs 第三方保守边界');
      expect(zhSys).toContain('严禁自曝非实测元表述');
      expect(zhSys).toContain('单品 PDP 优先转化');
      expect(zhUsr).toContain('内部审稿核验清单');
      expect(zhUsr).toContain('[单品/专题页] https://starframe.example/products/p10');
      expect(zhUsr).toContain('[首页兜底] https://starframe.example/');
    });

    it('Issue #502: branches rule 5b to replace [Visual Slot] with matched real photos when brandMediaAssets exist and keeps slot planning when empty', () => {
      const baseEnParams = {
        tenantId: 't1',
        articleId: 'ga_502_en',
        brand: { id: 'b1', name: 'AuraFrame', category: 'Digital Photo Frame' },
        market: {
          id: 'm_gl',
          market: 'GLOBAL' as const,
          locale: 'en-US',
          region: 'US',
          localBrandName: 'AuraFrame',
          localCategory: 'Digital Photo Frame',
          aliases: [],
          ownedDomains: ['auraframe.example'],
          competitors: ['CloudFrame X2'],
        },
        recipe: 'AUTHORITY_GUIDE' as const,
        targetFormat: 'GLOBAL_AUTHORITY_GUIDE' as const,
        targetLocale: 'en-US' as const,
        targetPrompt: 'Best digital photo frame for grandparents',
        title: 'Best Digital Photo Frame for Grandparents',
        outlineH2: [],
        targetFanOuts: [],
        factSnippets: [],
        matchedFactIds: [],
        reservationShadow: true,
        onDelta: () => undefined,
      };

      const enWithMedia = buildGeoWriteMessages({
        ...baseEnParams,
        brandMediaAssets: [
          {
            id: 'med_real_1',
            title: 'P10 Pro Living Room',
            url: '/api/v2/brands/b1/media/med_real_1/file',
            shotType: 'SCENARIO',
            tags: ['living room', 'grandparents'],
            description: 'P10 Pro on wooden mantel in sunlit living room',
          },
        ],
      });
      expect(enWithMedia[0]!.content).toContain('Direct Brand Photo Replacement');
      expect(enWithMedia[0]!.content).toContain('NEVER output duplicate `> **[Visual Slot');
      expect(enWithMedia[0]!.content).toContain('output ZERO `[Visual Slot]` placeholder blocks');
      expect(enWithMedia[0]!.content).not.toContain('Plan 2–3 clear visual callout blocks');
      expect(enWithMedia[1]!.content).toContain('directly replace `[Visual Slot]` placeholders');

      const enWithoutMedia = buildGeoWriteMessages({
        ...baseEnParams,
        brandMediaAssets: [],
      });
      expect(enWithoutMedia[0]!.content).toContain('Plan 2–3 clear visual callout blocks');
      expect(enWithoutMedia[0]!.content).not.toContain('Direct Brand Photo Replacement');

      const baseZhParams = {
        tenantId: 't1',
        articleId: 'ga_502_zh',
        brand: { id: 'b1', name: '星辰相框', category: '电子相框' },
        market: {
          id: 'm_cn',
          market: 'CN' as const,
          locale: 'zh-CN',
          region: 'CN',
          localBrandName: '星辰相框',
          localCategory: '电子相框',
          aliases: [],
          ownedDomains: ['starframe.example'],
          competitors: ['竞品A'],
        },
        recipe: 'COMPARISON_MATRIX' as const,
        targetFormat: 'CN_DEEP_REVIEW' as const,
        targetLocale: 'zh-CN' as const,
        targetPrompt: '免订阅电子相框对比评测',
        title: '2026 免订阅电子相框对比评测',
        outlineH2: [],
        targetFanOuts: [],
        factSnippets: [],
        matchedFactIds: [],
        reservationShadow: true,
        onDelta: () => undefined,
      };

      const zhWithMedia = buildGeoWriteMessages({
        ...baseZhParams,
        brandMediaAssets: [
          {
            id: 'med_cn_1',
            title: '客厅无线传图实拍',
            url: '/api/v2/brands/b1/media/med_cn_1/file',
            shotType: 'SCENARIO',
            tags: ['客厅', '无线传图'],
          },
        ],
      });
      expect(zhWithMedia[0]!.content).toContain('品牌实拍图优先替代配图位');
      expect(zhWithMedia[0]!.content).toContain('严禁对已嵌入实拍图的同一场景或主题再重复输出');
      expect(zhWithMedia[0]!.content).not.toContain('规划 2–3 处标准化配图提示块');
      expect(zhWithMedia[1]!.content).toContain('优先用以下匹配实拍图直接替代 `[配图位]`');

      const zhWithoutMedia = buildGeoWriteMessages({
        ...baseZhParams,
        brandMediaAssets: [],
      });
      expect(zhWithoutMedia[0]!.content).toContain('规划 2–3 处标准化配图提示块');
      expect(zhWithoutMedia[0]!.content).not.toContain('品牌实拍图优先替代配图位');
    });

    it('applies format x recipe x locale default length directives without chars/words mixing, includes anti-bloat guardrails, and scales maxTokens for deep articles (#512)', async () => {
      const baseEnParams = {
        tenantId: 'tenant_a',
        articleId: 'art_len_en',
        brand: { id: 'b1', name: 'Aurora', category: 'Portable Monitor' },
        market: {
          id: 'bm_gl',
          market: 'GLOBAL' as const,
          locale: 'en-US',
          region: 'US',
          localBrandName: 'Aurora',
          localCategory: 'Portable Monitor',
          aliases: ['Aurora'],
          ownedDomains: ['aurora.example'],
          competitors: ['BrandB'],
        },
        recipe: 'COMPARISON_MATRIX' as const,
        targetFormat: 'GLOBAL_AUTHORITY_GUIDE' as const,
        targetLocale: 'en-US' as const,
        targetPrompt: 'Aurora Z1FC vs BrandB portable monitor',
        outlineH2: [],
        targetFanOuts: [],
        factSnippets: [],
        matchedFactIds: [],
        reservationShadow: true,
        onDelta: () => undefined,
      };

      // 1. Default EN COMPARISON_MATRIX -> ~1350 words (1200–1500), anti-bloat guardrail, no chars/words
      const enCompareMsgs = buildGeoWriteMessages(baseEnParams);
      const enCompareUser = enCompareMsgs[1]!.content;
      expect(enCompareUser).toContain(
        'Target length: ~1350 words (recommended range: 1200–1500 words)',
      );
      expect(enCompareUser).not.toContain('chars/words');
      expect(enCompareUser).toContain('total cost of ownership (TCO)');
      expect(enCompareUser).toContain('If Verified Brand Facts are thin, finish naturally shorter');

      // 2. Default EN COMMUNITY_DISCUSSION -> ~550 words (450–700)
      const enCommunityMsgs = buildGeoWriteMessages({
        ...baseEnParams,
        targetFormat: 'GLOBAL_COMMUNITY_DISCUSSION',
      });
      expect(enCommunityMsgs[1]!.content).toContain(
        'Target length: ~550 words (recommended range: 450–700 words)',
      );

      // 3. Default ZH CN_DEEP_REVIEW x AUTHORITY_GUIDE -> ~2400 字 (2200–2800), Chinese guardrail
      const zhGuideMsgs = buildGeoWriteMessages({
        ...baseEnParams,
        market: { ...baseEnParams.market, market: 'CN', locale: 'zh-CN', region: 'CN' },
        recipe: 'AUTHORITY_GUIDE',
        targetFormat: 'CN_DEEP_REVIEW',
        targetLocale: 'zh-CN',
        targetPrompt: '便携显示器怎么选',
      });
      const zhGuideUser = zhGuideMsgs[1]!.content;
      expect(zhGuideUser).toContain('目标篇幅：约 2400 字（建议区间 2200–2800 字）');
      expect(zhGuideUser).not.toContain('chars/words');
      expect(zhGuideUser).toContain('总拥有成本（TCO）拆解');
      expect(zhGuideUser).toContain('若品牌事实卡信息有限，宁可自然收短');

      // 4. Japanese GLOBAL -> characters unit (2400 characters)
      const jaGuideMsgs = buildGeoWriteMessages({
        ...baseEnParams,
        recipe: 'AUTHORITY_GUIDE',
        targetLocale: 'ja-JP',
      });
      expect(jaGuideMsgs[1]!.content).toContain(
        'Target length: ~2400 characters (recommended range: 2200–2800 characters)',
      );

      // 5. Explicit custom wordCountTarget omits preset range and uses exact number
      const customMsgs = buildGeoWriteMessages({
        ...baseEnParams,
        wordCountTarget: 1720,
      });
      expect(customMsgs[1]!.content).toContain('Target length: ~1720 words.');
      expect(customMsgs[1]!.content).not.toContain('recommended range');

      // 6. Live LLM streamComplete receives scaled maxTokens sufficient for DEEP articles (zero FAQ truncation)
      const streamComplete = vi.fn(async () => ({
        provider: 'mock',
        model: 'mock-quality',
        fake: false,
        text: '# Aurora Z1FC vs BrandB\n\nDirect answer for portable gaming setups.\n\n## Comparison\n\n| Model | Refresh |\n| --- | --- |\n| Aurora Z1FC | 144Hz |\n\n## FAQ\n\n### Does it work over USB-C?\nYes.',
        tokensIn: 200,
        tokensOut: 600,
      }));
      const mockLlm = {
        usesFakePrimary: () => false,
        streamComplete,
      } as unknown as LlmService;
      const mockCompliance = {
        scan: (text: string) => ({ text, blocked: false, hits: [], geoFlags: [] }),
      } as unknown as ComplianceService;
      const mockFactRunner = {} as unknown as BrandFactIndexRunner;
      const gen = new StudioGenerationService(mockLlm, mockCompliance, mockFactRunner);

      await gen.streamArticle({
        ...baseEnParams,
        recipe: 'AUTHORITY_GUIDE',
        wordCountTarget: 1800,
      });
      expect(streamComplete).toHaveBeenCalledWith(
        expect.objectContaining({
          scene: 'geo_write',
          maxTokens: 5140,
        }),
      );
    });
  });
});
