import { describe, expect, it } from 'vitest';
import {
  DEFAULT_ROI_REPORT_SHARE_TTL_DAYS,
  NEAR_MISS_TIERS,
  NEAR_MISS_TIER_EN_LABELS,
  NEAR_MISS_TIER_LABELS,
  createGeoRoiReportSchema,
  createGeoRoiReportShareSchema,
  createNearMissBoostBriefSchema,
  nearMissQuerySchema,
  roiReportDateInputSchema,
  sanitizeSummaryForPublicReport,
  type GeoRoiReportSummaryDto,
} from './roi-report';
import { computeDifferenceInDifferences, computeWilsonInterval } from './stats';

describe('roi-report.ts — Near-Miss tiers, ROI report schemas & public sanitization', () => {
  it('defines all 4 Near-Miss tiers with CN/EN labels and validates query & boost schemas', () => {
    expect(NEAR_MISS_TIERS).toEqual([
      'OPENED_NOT_CITED',
      'RETRIEVED_NOT_CITED',
      'CRAWLED_NOT_CITED',
      'MENTIONED_NOT_OWNED',
    ]);
    for (const tier of NEAR_MISS_TIERS) {
      expect(NEAR_MISS_TIER_LABELS[tier].length).toBeGreaterThan(3);
      expect(NEAR_MISS_TIER_EN_LABELS[tier].length).toBeGreaterThan(3);
    }

    expect(nearMissQuerySchema.parse({})).toEqual({ days: 30, limit: 50 });
    expect(
      nearMissQuerySchema.parse({
        market: 'GLOBAL',
        days: '14',
        tier: 'OPENED_NOT_CITED',
        sourceKind: 'OWNED',
        limit: '25',
      }),
    ).toEqual({
      market: 'GLOBAL',
      days: 14,
      tier: 'OPENED_NOT_CITED',
      sourceKind: 'OWNED',
      limit: 25,
    });
    expect(nearMissQuerySchema.safeParse({ days: '0' }).success).toBe(false);
    expect(nearMissQuerySchema.safeParse({ days: '91' }).success).toBe(false);

    expect(
      createNearMissBoostBriefSchema.safeParse({
        market: 'GLOBAL',
        tier: 'OPENED_NOT_CITED',
        targetPrompt: 'Best quiet 4-bay NAS 2026',
        sourceUrl: 'https://brand.example.com/nas-guide',
      }).success,
    ).toBe(true);
    expect(
      createNearMissBoostBriefSchema.safeParse({
        tier: 'OPENED_NOT_CITED',
        targetPrompt: 'Best quiet 4-bay NAS 2026',
        sourceUrl: 'javascript:alert(1)',
      }).success,
    ).toBe(false);
  });

  it('validates createGeoRoiReportSchema date order, whiteLabelOrg blank normalization, and share TTL', () => {
    const parsed = createGeoRoiReportSchema.parse({
      market: 'GLOBAL',
      title: 'October 2026 GEO Growth Review',
      periodStart: '2026-10-01',
      periodEnd: '2026-10-31',
      locale: 'en-US',
      whiteLabelOrg: '  Acme Growth Agency  ',
    });
    expect(parsed.whiteLabelOrg).toBe('Acme Growth Agency');

    const blankWhiteLabel = createGeoRoiReportSchema.parse({
      periodStart: '2026-10-01T00:00:00Z',
      periodEnd: '2026-10-31T23:59:59Z',
      whiteLabelOrg: '   ',
    });
    expect(blankWhiteLabel.whiteLabelOrg).toBeNull();

    // Rejects inverted periodStart > periodEnd
    expect(
      createGeoRoiReportSchema.safeParse({
        periodStart: '2026-11-01',
        periodEnd: '2026-10-01',
      }).success,
    ).toBe(false);

    expect(createGeoRoiReportShareSchema.parse(undefined)).toEqual({
      ttlDays: DEFAULT_ROI_REPORT_SHARE_TTL_DAYS,
    });
    expect(createGeoRoiReportShareSchema.safeParse({ ttlDays: 91 }).success).toBe(false);
  });

  it('strips pointsRoi and internal fields when sanitizing summary for public white-label share', () => {
    const wilson = computeWilsonInterval(12, 20);
    const did = computeDifferenceInDifferences({
      treatmentBaseline: 0.25,
      treatmentCurrent: 0.6,
      controlBaseline: 0.25,
      controlCurrent: 0.3,
    });

    const summary: GeoRoiReportSummaryDto & { internalSecret?: string } = {
      version: 1,
      overview: {
        totalObservations: 20,
        mentionHits: 12,
        mentionRate: 0.6,
        mentionWilson: wilson,
        citationHits: 8,
        citationRate: 0.4,
        ownedCitationHits: 5,
        ownedCitationRate: 0.25,
        confidenceLevel: wilson.confidenceLevel,
        did,
      },
      byEngine: [
        {
          engine: 'perplexity',
          observations: 20,
          mentionRate: 0.6,
          citationRate: 0.4,
          ownedCitationRate: 0.25,
          avgPosition: 1.8,
          mentionWilson: wilson,
        },
      ],
      nearMiss: {
        totalOpportunities: 14,
        boostBriefsCreated: 3,
        convertedToCited: 2,
        tierCounts: {
          OPENED_NOT_CITED: 4,
          RETRIEVED_NOT_CITED: 5,
          CRAWLED_NOT_CITED: 2,
          MENTIONED_NOT_OWNED: 3,
        },
      },
      funnel: {
        publishedTotal: 10,
        l1Count: 6,
        l2Count: 2,
        l3Count: 2,
        crawlCheckedCount: 9,
        crawlOkCount: 8,
        crawlOkRate: 0.8889,
        indexNowAttemptedCount: 6,
        indexNowSuccessCount: 5,
        indexNowRate: 0.8333,
      },
      channelRanking: [
        {
          channel: 'Ghost Blog',
          provider: 'GHOST',
          mode: 'L1_API',
          publishedCount: 4,
          completedRetestCount: 3,
          citationHitCount: 2,
          citationHitRate: 0.6667,
          citationHitWilson: computeWilsonInterval(2, 3),
          avgMentionRateDelta: 0.25,
        },
      ],
      milestoneTrend: [
        {
          milestoneDay: 7,
          trials: 20,
          hits: 12,
          mentionRate: 0.6,
          wilson,
          controlMentionRate: 0.3,
          did,
        },
      ],
      pointsRoi: {
        totalPointsSpent: 120,
        articlesPublished: 10,
        citationHitsGained: 5,
        pointsPerPublishedArticle: 12,
        pointsPerCitationHit: 24,
      },
      internalSecret: 'should-not-leak',
    };

    const sanitized = sanitizeSummaryForPublicReport(summary);
    expect('pointsRoi' in sanitized).toBe(false);
    expect('internalSecret' in (sanitized as Record<string, unknown>)).toBe(false);
    expect(sanitized.overview.did?.netLift).toBe(0.3);
    expect(sanitized.channelRanking[0]?.provider).toBe('GHOST');
  });

  it('rejects impossible calendar dates on exact field paths while accepting valid leap days', () => {
    const invalidDates = [
      '2026-99-99',
      '2026-02-31',
      '2026-02-29',
      '2026-04-31',
      '2026-02-31T00:00:00Z',
    ];

    for (const badDate of invalidDates) {
      expect(roiReportDateInputSchema.safeParse(badDate).success, badDate).toBe(false);

      const badStart = createGeoRoiReportSchema.safeParse({
        periodStart: badDate,
        periodEnd: '2026-12-31',
      });
      expect(badStart.success, `periodStart=${badDate}`).toBe(false);
      if (!badStart.success) {
        expect(badStart.error.issues[0]?.path).toEqual(['periodStart']);
      }

      const badEnd = createGeoRoiReportSchema.safeParse({
        periodStart: '2026-01-01',
        periodEnd: badDate,
      });
      expect(badEnd.success, `periodEnd=${badDate}`).toBe(false);
      if (!badEnd.success) {
        expect(badEnd.error.issues[0]?.path).toEqual(['periodEnd']);
      }
    }

    // Valid leap days pass both standalone and full create schema
    expect(roiReportDateInputSchema.safeParse('2028-02-29').success).toBe(true);
    expect(roiReportDateInputSchema.safeParse('2028-02-29T12:00:00Z').success).toBe(true);
    expect(
      createGeoRoiReportSchema.safeParse({
        periodStart: '2028-02-29',
        periodEnd: '2028-02-29T12:00:00Z',
      }).success,
    ).toBe(true);
  });

  it('deeply strips polluted unwhitelisted keys across all nested summary objects', () => {
    const pollutedWilson = {
      ...computeWilsonInterval(10, 20),
      tenantId: 'ten_wilson',
      secret: 'sec_wilson',
    };
    const pollutedDid = {
      ...computeDifferenceInDifferences({
        treatmentBaseline: 0.2,
        treatmentCurrent: 0.5,
        controlBaseline: 0.2,
        controlCurrent: 0.25,
      }),
      userId: 'usr_did',
      secret: 'sec_did',
    };
    const pollutedSummary = {
      version: 1 as const,
      overview: {
        totalObservations: 20,
        mentionHits: 10,
        mentionRate: 0.5,
        mentionWilson: pollutedWilson,
        citationHits: 5,
        citationRate: 0.25,
        ownedCitationHits: 3,
        ownedCitationRate: 0.15,
        confidenceLevel: 'MEDIUM' as const,
        did: pollutedDid,
        tenantId: 'ten_overview',
      },
      byEngine: [
        {
          engine: 'chatgpt',
          observations: 20,
          mentionRate: 0.5,
          citationRate: 0.25,
          ownedCitationRate: 0.15,
          avgPosition: 2,
          mentionWilson: pollutedWilson,
          secret: 'sec_engine',
        },
      ],
      nearMiss: {
        totalOpportunities: 1,
        boostBriefsCreated: 0,
        convertedToCited: 0,
        tierCounts: {
          OPENED_NOT_CITED: 1,
          RETRIEVED_NOT_CITED: 0,
          CRAWLED_NOT_CITED: 0,
          MENTIONED_NOT_OWNED: 0,
          extraTierLeak: 99,
        },
      },
      funnel: {
        publishedTotal: 1,
        l1Count: 1,
        l2Count: 0,
        l3Count: 0,
        crawlCheckedCount: 1,
        crawlOkCount: 1,
        crawlOkRate: 1,
        indexNowAttemptedCount: 1,
        indexNowSuccessCount: 1,
        indexNowRate: 1,
        tenantId: 'ten_funnel',
        walletBalance: 8888,
        secret: 'sec_funnel',
      },
      channelRanking: [
        {
          channel: 'Ghost',
          publishedCount: 1,
          completedRetestCount: 1,
          citationHitCount: 1,
          citationHitRate: 1,
          citationHitWilson: pollutedWilson,
          avgMentionRateDelta: 0.1,
          userId: 'usr_channel',
        },
      ],
      milestoneTrend: [
        {
          milestoneDay: 7,
          trials: 10,
          hits: 5,
          mentionRate: 0.5,
          wilson: pollutedWilson,
          did: pollutedDid,
          walletBalance: 7777,
        },
      ],
    } as unknown as GeoRoiReportSummaryDto;

    const sanitized = sanitizeSummaryForPublicReport(pollutedSummary);
    const serialized = JSON.stringify(sanitized);
    for (const forbidden of [
      'tenantId',
      'userId',
      'walletBalance',
      'secret',
      'ten_wilson',
      'sec_wilson',
      'usr_did',
      'ten_funnel',
      'sec_funnel',
      'extraTierLeak',
    ]) {
      expect(serialized).not.toContain(forbidden);
    }
    expect(sanitized.overview.mentionWilson).toEqual(computeWilsonInterval(10, 20));
    expect(sanitized.funnel.publishedTotal).toBe(1);
    expect(sanitized.milestoneTrend[0]?.did?.netLift).toBe(0.25);
  });

  it('preserves whitelisted top1RatePct, top3RatePct, mrrScore, and avgPosition in public ROI report summary (#443)', () => {
    const summary: GeoRoiReportSummaryDto = {
      version: 1,
      overview: {
        totalObservations: 10,
        mentionHits: 6,
        mentionRate: 0.6,
        mentionWilson: computeWilsonInterval(6, 10),
        citationHits: 5,
        citationRate: 0.5,
        ownedCitationHits: 3,
        ownedCitationRate: 0.3,
        avgPosition: 1.5,
        top1RatePct: 40,
        top3RatePct: 60,
        mrrScore: 50,
        confidenceLevel: 'MEDIUM',
        did: null,
      },
      byEngine: [
        {
          engine: 'chatgpt',
          observations: 10,
          mentionRate: 0.6,
          citationRate: 0.5,
          ownedCitationRate: 0.3,
          avgPosition: 1.5,
          top1RatePct: 40,
          top3RatePct: 60,
          mrrScore: 50,
          mentionWilson: computeWilsonInterval(6, 10),
        },
      ],
      nearMiss: {
        totalOpportunities: 0,
        boostBriefsCreated: 0,
        convertedToCited: 0,
        tierCounts: {
          OPENED_NOT_CITED: 0,
          RETRIEVED_NOT_CITED: 0,
          CRAWLED_NOT_CITED: 0,
          MENTIONED_NOT_OWNED: 0,
        },
      },
      funnel: {
        publishedTotal: 0,
        l1Count: 0,
        l2Count: 0,
        l3Count: 0,
        crawlCheckedCount: 0,
        crawlOkCount: 0,
        crawlOkRate: null,
        indexNowAttemptedCount: 0,
        indexNowSuccessCount: 0,
        indexNowRate: null,
      },
      channelRanking: [],
      milestoneTrend: [],
    };

    const sanitized = sanitizeSummaryForPublicReport(summary);
    expect(sanitized.overview.avgPosition).toBe(1.5);
    expect(sanitized.overview.top1RatePct).toBe(40);
    expect(sanitized.overview.top3RatePct).toBe(60);
    expect(sanitized.overview.mrrScore).toBe(50);
    expect(sanitized.byEngine[0]?.top1RatePct).toBe(40);
    expect(sanitized.byEngine[0]?.top3RatePct).toBe(60);
    expect(sanitized.byEngine[0]?.mrrScore).toBe(50);
  });

  it('whitelists new weekly report fields (ownedCitationShare, previousPeriod, byProductLine, weeklyChanges, workSummary, nextActions) while stripping polluted keys and pointsRoi (#498)', () => {
    const wilson = computeWilsonInterval(12, 20);
    const pollutedWeeklySummary = {
      version: 1 as const,
      overview: {
        totalObservations: 20,
        mentionHits: 12,
        mentionRate: 0.6,
        mentionWilson: wilson,
        citationHits: 15,
        citationRate: 0.75,
        ownedCitationHits: 6,
        ownedCitationRate: 0.3,
        top1Hits: 5,
        top1RatePct: 25,
        top3Hits: 10,
        top3RatePct: 50,
        confidenceLevel: 'MEDIUM' as const,
        did: null,
      },
      ownedCitationShare: {
        ownedCitations: 8,
        totalCitations: 32,
        shareRate: 0.25,
        tenantId: 'ten_leak_share',
      },
      previousPeriod: {
        periodStart: '2026-11-11T00:00:00.000Z',
        periodEnd: '2026-11-17T23:59:59.999Z',
        totalObservations: 18,
        mentionHits: 9,
        mentionRate: 0.5,
        top1Hits: 3,
        top1RatePct: 16.7,
        top3Hits: 7,
        top3RatePct: 38.9,
        ownedCitationHits: 4,
        ownedCitationRate: 0.2222,
        ownedCitationShare: 0.2,
        mentionRateDeltaPp: 10,
        top1RateDeltaPp: 8.3,
        ownedCitationRateDeltaPp: 7.8,
        secret: 'prev_secret',
      },
      byProductLine: [
        {
          productLineId: 'pl_nas',
          productLineName: 'Home NAS',
          observations: 12,
          mentionHits: 8,
          mentionRate: 0.6667,
          mentionRateDeltaPp: 12.5,
          top1Hits: 4,
          top1RatePct: 33.3,
          top3Hits: 7,
          top3RatePct: 58.3,
          ownedCitationHits: 4,
          ownedCitationRate: 0.3333,
          ownedCitationRateDeltaPp: 8.3,
          topCompetitor: {
            name: 'Synology',
            mentionHits: 9,
            observations: 12,
            mentionRate: 0.75,
            userId: 'usr_comp_leak',
          },
          tenantId: 'ten_pl_leak',
        },
      ],
      byEngine: [
        {
          engine: 'chatgpt',
          observations: 20,
          mentionHits: 12,
          mentionRate: 0.6,
          citationRate: 0.75,
          ownedCitationHits: 6,
          ownedCitationRate: 0.3,
          avgPosition: 1.8,
          top1Hits: 5,
          top1RatePct: 25,
          mentionRateDeltaPp: 10,
          ownedCitationRateDeltaPp: 5,
          top1RateDeltaPp: 5,
          mentionWilson: wilson,
        },
      ],
      weeklyChanges: {
        improvements: [
          {
            kind: 'PROMPT_LIFT' as const,
            promptText: 'Best quiet 4-bay NAS',
            productLineName: 'Home NAS',
            previousMentionRate: 0.25,
            currentMentionRate: 0.75,
            mentionRateDeltaPp: 50,
            previousBestPosition: 3,
            currentBestPosition: 1,
            previousHits: 1,
            previousObservations: 4,
            currentHits: 3,
            currentObservations: 4,
            secret: 'imp_leak',
          },
        ],
        gaps: [
          {
            promptText: 'Quiet NAS for video editors',
            productLineName: 'Home NAS',
            observations: 4,
            mentionHits: 0,
            mentionRate: 0,
            topCompetitors: ['Synology', 'QNAP'],
            topCitedDomains: [{ domain: 'nascompares.com', count: 3, tenantId: 'dom_leak' }],
            walletBalance: 999,
          },
        ],
        topCompetingDomains: [{ domain: 'nascompares.com', count: 7, secret: 'top_dom_leak' }],
        extraLeak: 'changes_leak',
      },
      workSummary: {
        runsCompleted: 2,
        promptsCovered: 8,
        validObservations: 20,
        briefsCreatedOrUpdated: 4,
        articlesGenerated: 3,
        readyUnpublishedArticles: 2,
        highScoreReadyArticles: 2,
        publishedArticles: 1,
        completedRetests: 1,
        retestNewCitationHits: 1,
        articles: [
          {
            title: 'Quiet 4-Bay NAS Benchmark',
            productLineName: 'Home NAS',
            geoScore: 86,
            status: 'READY' as const,
            createdAt: '2026-11-22T08:00:00.000Z',
            tenantId: 'art_leak',
          },
        ],
        retestHits: [
          {
            articleTitle: 'Quiet 4-Bay NAS Benchmark',
            channel: 'Official Blog',
            provider: 'SHOPIFY' as const,
            publishedUrl: 'https://astravault.example/blog/quiet-nas',
            milestoneDay: 7,
            beforeMentionRate: 0.2,
            afterMentionRate: 0.7,
            mentionRateDeltaPp: 50,
            citationHit: true,
            userId: 'retest_leak',
          },
        ],
        points: 500,
      },
      nextActions: [
        {
          priority: 1 as const,
          code: 'PUBLISH_READY_ARTICLES' as const,
          title: 'Publish 2 ready articles',
          detail: 'Enable D+7 retest after publish.',
          tenantId: 'act_leak',
        },
      ],
      nearMiss: {
        totalOpportunities: 0,
        boostBriefsCreated: 0,
        convertedToCited: 0,
        tierCounts: {
          OPENED_NOT_CITED: 0,
          RETRIEVED_NOT_CITED: 0,
          CRAWLED_NOT_CITED: 0,
          MENTIONED_NOT_OWNED: 0,
        },
      },
      funnel: {
        publishedTotal: 1,
        l1Count: 1,
        l2Count: 0,
        l3Count: 0,
        crawlCheckedCount: 1,
        crawlOkCount: 1,
        crawlOkRate: 1,
        indexNowAttemptedCount: 1,
        indexNowSuccessCount: 1,
        indexNowRate: 1,
      },
      channelRanking: [],
      milestoneTrend: [],
      pointsRoi: {
        totalPointsSpent: 120,
        articlesPublished: 1,
        citationHitsGained: 1,
        pointsPerPublishedArticle: 120,
        pointsPerCitationHit: 120,
      },
    } as unknown as GeoRoiReportSummaryDto;

    const sanitized = sanitizeSummaryForPublicReport(pollutedWeeklySummary);
    const serialized = JSON.stringify(sanitized);
    for (const forbidden of [
      'pointsRoi',
      'ten_leak_share',
      'prev_secret',
      'usr_comp_leak',
      'ten_pl_leak',
      'imp_leak',
      'dom_leak',
      'walletBalance',
      'top_dom_leak',
      'changes_leak',
      'art_leak',
      'retest_leak',
      '"points"',
      'act_leak',
    ]) {
      expect(serialized).not.toContain(forbidden);
    }

    expect(sanitized.overview.top1Hits).toBe(5);
    expect(sanitized.overview.top3Hits).toBe(10);
    expect(sanitized.ownedCitationShare).toEqual({
      ownedCitations: 8,
      totalCitations: 32,
      shareRate: 0.25,
    });
    expect(sanitized.previousPeriod?.mentionRateDeltaPp).toBe(10);
    expect(sanitized.byProductLine?.[0]?.topCompetitor).toEqual({
      name: 'Synology',
      mentionHits: 9,
      observations: 12,
      mentionRate: 0.75,
    });
    expect(sanitized.byEngine[0]?.mentionHits).toBe(12);
    expect(sanitized.byEngine[0]?.mentionRateDeltaPp).toBe(10);
    expect(sanitized.weeklyChanges?.improvements[0]?.mentionRateDeltaPp).toBe(50);
    expect(sanitized.weeklyChanges?.gaps[0]?.topCompetitors).toEqual(['Synology', 'QNAP']);
    expect(sanitized.workSummary?.articles[0]?.geoScore).toBe(86);
    expect(sanitized.workSummary?.retestHits[0]?.citationHit).toBe(true);
    expect(sanitized.nextActions?.[0]?.code).toBe('PUBLISH_READY_ARTICLES');
  });
});
