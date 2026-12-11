import { createHmac } from 'node:crypto';
import { describe, expect, it, vi } from 'vitest';
import type { GeoRoiReportSummaryDto } from '@geomix/shared';
import {
  FeishuWebhookService,
  buildFeishuTestCard,
  buildFeishuWeeklyReportCard,
  signFeishuWebhook,
} from './feishu-webhook.service';

function makeSummary(): GeoRoiReportSummaryDto {
  return {
    version: 1,
    overview: {
      totalObservations: 40,
      mentionHits: 15,
      mentionRate: 0.385,
      mentionWilson: {
        hits: 15,
        trials: 40,
        rate: 0.385,
        lower: 0.25,
        upper: 0.54,
        halfWidth: 0.145,
        z: 1.96,
        confidenceLevel: 'MEDIUM',
      },
      citationHits: 8,
      citationRate: 0.2,
      ownedCitationHits: 4,
      ownedCitationRate: 0.1,
      top1Hits: 9,
      top1RatePct: 22.5,
      confidenceLevel: 'MEDIUM',
      did: null,
    },
    previousPeriod: {
      periodStart: '2026-11-28T00:00:00.000Z',
      periodEnd: '2026-12-04T23:59:59.999Z',
      totalObservations: 40,
      mentionHits: 14,
      mentionRate: 0.343,
      top1Hits: 8,
      top1RatePct: 20.0,
      top3Hits: 12,
      top3RatePct: 30.0,
      ownedCitationHits: 3,
      ownedCitationRate: 0.075,
      ownedCitationShare: 0.4,
      mentionRateDeltaPp: 4.2,
      top1RateDeltaPp: 2.5,
      ownedCitationRateDeltaPp: 2.5,
    },
    byProductLine: [
      {
        productLineId: 'pl_1',
        productLineName: 'Portable Monitor',
        observations: 20,
        mentionHits: 9,
        mentionRate: 0.45,
        mentionRateDeltaPp: 5.0,
        top1Hits: 6,
        top1RatePct: 30.0,
        top3Hits: 8,
        top3RatePct: 40.0,
        ownedCitationHits: 3,
        ownedCitationRate: 0.15,
        ownedCitationRateDeltaPp: 3.0,
        topCompetitor: null,
      },
      {
        productLineId: 'pl_2',
        productLineName: 'Digital Frame',
        observations: 20,
        mentionHits: 6,
        mentionRate: 0.3,
        mentionRateDeltaPp: null,
        top1Hits: 3,
        top1RatePct: 15.0,
        top3Hits: 5,
        top3RatePct: 25.0,
        ownedCitationHits: 1,
        ownedCitationRate: 0.05,
        ownedCitationRateDeltaPp: null,
        topCompetitor: null,
      },
    ],
    byEngine: [],
    workSummary: {
      runsCompleted: 2,
      promptsCovered: 10,
      validObservations: 40,
      briefsCreatedOrUpdated: 5,
      articlesGenerated: 4,
      readyUnpublishedArticles: 2,
      highScoreReadyArticles: 2,
      publishedArticles: 3,
      completedRetests: 1,
      retestNewCitationHits: 1,
      articles: [],
      retestHits: [],
    },
    pointsRoi: {
      totalPointsSpent: 120,
      articlesPublished: 3,
      citationHitsGained: 1,
      pointsPerPublishedArticle: 40,
      pointsPerCitationHit: 120,
    },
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
      publishedTotal: 3,
      l1Count: 1,
      l2Count: 1,
      l3Count: 1,
      crawlCheckedCount: 1,
      crawlOkCount: 1,
      crawlOkRate: 1,
      indexNowAttemptedCount: 1,
      indexNowSuccessCount: 1,
      indexNowRate: 1,
    },
    channelRanking: [],
    milestoneTrend: [],
  };
}

describe('FeishuWebhookService', () => {
  it('computes HMAC-SHA256 signature matching official Feishu formula', () => {
    const ts = 1700000000;
    const secret = 'test_feishu_secret';
    const expected = createHmac('sha256', `${ts}\n${secret}`).update('').digest('base64');
    expect(signFeishuWebhook(ts, secret)).toBe(expected);
  });

  it('builds strictly concise Chinese card with only overall mention rate, Top-1 rate, product lines, and share button (no points or publish counts)', () => {
    const card = buildFeishuWeeklyReportCard({
      brandName: 'ARZOPA',
      market: 'GLOBAL',
      titlePrefix: null,
      periodStart: new Date('2026-12-05T00:00:00.000Z'),
      periodEnd: new Date('2026-12-11T04:00:00.000Z'),
      summary: makeSummary(),
      shareUrl: 'https://app.geomix.example/share/reports/tok_123',
      failedProductLines: ['Gaming Monitor'],
    });

    const serialized = JSON.stringify(card);
    expect(card.header.title.content).toBe('ARZOPA 海外 GEO 观测（12/05 ~ 12/11）');
    expect(serialized).toContain('综合品牌提及率');
    expect(serialized).toContain('38.5%（环比 +4.2pp）');
    expect(serialized).toContain('Top-1 首推率');
    expect(serialized).toContain('22.5%（环比 +2.5pp）');
    expect(serialized).toContain('Portable Monitor');
    expect(serialized).toContain('Digital Frame');
    expect(serialized).toContain('暂无上周基线');
    expect(serialized).toContain('Gaming Monitor');
    expect(serialized).toContain('查看完整周报');
    expect(serialized).toContain('https://app.geomix.example/share/reports/tok_123');
    // Strictly forbidden in card body
    expect(serialized).not.toContain('点数');
    expect(serialized).not.toContain('120');
    expect(serialized).not.toContain('新增内容');
    expect(serialized).not.toContain('发布数');
  });

  it('rejects non-Feishu URLs before issuing any network request', async () => {
    const fetchMock = vi.fn();
    const service = new FeishuWebhookService();
    const res = await service.sendCard({
      webhookUrl: 'https://169.254.169.254/latest/meta-data',
      card: buildFeishuTestCard({ brandName: 'Acme', market: 'GLOBAL' }),
      fetchImpl: fetchMock as unknown as typeof fetch,
    });
    expect(res.ok).toBe(false);
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it('sends signed payload and parses Feishu error code 19021 without retrying', async () => {
    const fetchMock = vi.fn(async () => ({
      ok: true,
      status: 200,
      json: async () => ({ code: 19021, msg: 'sign match fail' }),
    }));
    const service = new FeishuWebhookService();
    const res = await service.sendCard({
      webhookUrl: 'https://open.feishu.cn/open-apis/bot/v2/hook/abc12345-6789-abcd',
      secret: 'wrong_secret',
      card: buildFeishuTestCard({ brandName: 'Acme', market: 'CN' }),
      maxAttempts: 3,
      retryBaseDelayMs: 0,
      nowMs: () => 1700000000_000,
      fetchImpl: fetchMock as unknown as typeof fetch,
    });
    expect(res.ok).toBe(false);
    expect(res.errorCode).toBe(19021);
    expect(res.message).toContain('19021');
    expect(fetchMock).toHaveBeenCalledTimes(1);
    const body = JSON.parse(
      (fetchMock.mock.calls[0] as unknown as [string, RequestInit])[1].body as string,
    );
    expect(body.timestamp).toBe('1700000000');
    expect(body.sign).toBe(signFeishuWebhook(1700000000, 'wrong_secret'));
  });
});
