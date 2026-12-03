import type { VisibilityCitationListResponse, VisibilityObservationRecord } from '@geomix/shared';
import { describe, expect, it } from 'vitest';
import {
  computeFilteredCitationsView,
  filterObservationsByExcludedDomains,
  formatTraceRunOptionLabel,
  mergeCitationDomainMeta,
  normalizeExcludedDomainsList,
  parseExcludedDomainsParam,
  serializeExcludedDomainsParam,
} from './visibility-citations-helpers';

describe('visibility-citations-helpers (#442)', () => {
  it('parses, normalizes, deduplicates, and serializes excludeDomains URL parameters cleanly', () => {
    expect(
      parseExcludedDomainsParam('https://www.Google.com/search?q=1, noise.example.org, google.com'),
    ).toEqual(['google.com', 'noise.example.org']);
    expect(parseExcludedDomainsParam('')).toEqual([]);
    expect(parseExcludedDomainsParam('not a domain, javascript:alert(1)')).toEqual([]);
    expect(normalizeExcludedDomainsList(['WWW.Foo.com', 'foo.com', 'bar.io'])).toEqual([
      'foo.com',
      'bar.io',
    ]);
    expect(serializeExcludedDomainsParam(['foo.com', 'bar.io'])).toBe('foo.com,bar.io');
    expect(serializeExcludedDomainsParam([])).toBeNull();
  });

  it('recomputes sourceBreakdown counts, percentages, visibleDomains, and visibleUrlRows when domains are excluded', () => {
    const sample: VisibilityCitationListResponse = {
      page: 1,
      pageSize: 50,
      total: 3,
      totalCitations: 10,
      sourceBreakdown: {
        OWNED: 2,
        COMPETITOR: 3,
        AUTHORITY: 0,
        SOCIAL: 0,
        ECOMMERCE: 0,
        OTHER: 5,
      },
      items: [
        {
          domain: 'noise.example.com',
          sourceKind: 'OTHER',
          citationCount: 5,
          questionCount: 4,
          topUrls: [{ url: 'https://noise.example.com/a', title: 'Noise A', count: 5 }],
        },
        {
          domain: 'comp.example.com',
          sourceKind: 'COMPETITOR',
          citationCount: 3,
          questionCount: 2,
          topUrls: [{ url: 'https://comp.example.com/vs', title: 'Comp VS', count: 3 }],
        },
        {
          domain: 'brand.example.com',
          sourceKind: 'OWNED',
          citationCount: 2,
          questionCount: 2,
          topUrls: [{ url: 'https://brand.example.com/guide', title: 'Brand Guide', count: 2 }],
        },
      ],
    };

    const meta = mergeCitationDomainMeta(new Map(), sample.items);
    const full = computeFilteredCitationsView({
      citations: sample,
      excludedDomains: [],
      domainMetaLookup: meta,
    });
    expect(full.totalAllSources).toBe(10);
    expect(full.sourcePercentages.OWNED).toBe(20);
    expect(full.sourcePercentages.COMPETITOR).toBe(30);
    expect(full.sourcePercentages.OTHER).toBe(50);

    const excluded = computeFilteredCitationsView({
      citations: sample,
      excludedDomains: ['noise.example.com'],
      domainMetaLookup: meta,
    });
    expect(excluded.totalAllSources).toBe(5);
    expect(excluded.effectiveBreakdown).toEqual({
      OWNED: 2,
      COMPETITOR: 3,
      AUTHORITY: 0,
      SOCIAL: 0,
      ECOMMERCE: 0,
      OTHER: 0,
    });
    expect(excluded.sourcePercentages.OWNED).toBe(40);
    expect(excluded.sourcePercentages.COMPETITOR).toBe(60);
    expect(excluded.sourcePercentages.OTHER).toBe(0);
    expect(excluded.visibleDomains.map((d) => d.domain)).toEqual([
      'comp.example.com',
      'brand.example.com',
    ]);
    expect(excluded.visibleUrlRows.map((r) => r.domain)).toEqual([
      'comp.example.com',
      'brand.example.com',
    ]);

    // Even when server returns a sourceKind-filtered subset (only OWNED), domainMetaLookup preserves OTHER deduction
    const ownedSubsetOnly: VisibilityCitationListResponse = {
      ...sample,
      total: 1,
      totalCitations: 2,
      items: [sample.items[2]!],
    };
    const crossFilterExcluded = computeFilteredCitationsView({
      citations: ownedSubsetOnly,
      excludedDomains: ['noise.example.com'],
      domainMetaLookup: meta,
    });
    expect(crossFilterExcluded.effectiveBreakdown.OTHER).toBe(0);
    expect(crossFilterExcluded.totalAllSources).toBe(5);
    expect(crossFilterExcluded.sourcePercentages.OWNED).toBe(40);
  });

  it('filters trace observations citations by excluded domains without mutating original records', () => {
    const obs: VisibilityObservationRecord[] = [
      {
        id: 'obs_1',
        runId: 'run_1',
        profileId: 'bm_1',
        brandId: 'b_1',
        brandMarketId: 'bm_1',
        questionId: null,
        promptText: 'Best NAS',
        engine: 'google_aio',
        status: 'SUCCESS',
        collectorKind: 'remote_scraper',
        answerText: 'Answer',
        brandMentioned: true,
        brandPosition: 1,
        brandSentiment: 'positive',
        brandPassage: 'Answer',
        competitorHits: [],
        fanOutQueries: [],
        judgeModel: 'rule',
        tokensIn: 0,
        tokensOut: 0,
        error: null,
        checkedAt: '2026-11-20T00:00:00.000Z',
        createdAt: '2026-11-20T00:00:00.000Z',
        citations: [
          {
            id: 'c1',
            url: 'https://noise.example.com/x',
            domain: 'noise.example.com',
            title: 'Noise',
            snippet: null,
            sourceKind: 'OTHER',
            position: 1,
            createdAt: '2026-11-20T00:00:00.000Z',
          },
          {
            id: 'c2',
            url: 'https://rtings.com/nas',
            domain: 'rtings.com',
            title: 'RTINGS',
            snippet: null,
            sourceKind: 'AUTHORITY',
            position: 2,
            createdAt: '2026-11-20T00:00:00.000Z',
          },
        ],
      },
    ];

    const filtered = filterObservationsByExcludedDomains(obs, ['noise.example.com']);
    expect(filtered[0]?.citations.map((c) => c.domain)).toEqual(['rtings.com']);
    expect(obs[0]?.citations).toHaveLength(2);
  });

  it('formats trace run dropdown labels with product line name and MM-DD HH:mm (#462)', () => {
    const labelMap = new Map([['pl_1', '便携显示器']]);
    expect(
      formatTraceRunOptionLabel(
        {
          id: 'r1',
          name: '便携屏例行监测',
          createdAt: '2026-12-03T01:30:00.000Z',
          productLineId: 'pl_1',
          productLineName: null,
        } as unknown as Parameters<typeof formatTraceRunOptionLabel>[0],
        labelMap,
      ),
    ).toBe('便携显示器 · 12-03 09:30');
  });
});
