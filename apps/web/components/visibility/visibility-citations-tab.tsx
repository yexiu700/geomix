'use client';

import type {
  BrandProductLineDto,
  CitationSourceKind,
  GeoMarket,
  VisibilityCitationListResponse,
  VisibilityCitationSummaryItem,
  VisibilityFanOutItem,
  VisibilityObservationRecord,
  VisibilityOpportunitiesResponse,
  VisibilityRunRecord,
} from '@geomix/shared';
import {
  CITATION_SOURCE_KINDS,
  cleanShoppingCardTitle,
  isNonCounterableCitationUrl,
  resolveProductLineDisplayLabel,
} from '@geomix/shared';
import { Button, Checkbox, Select, Table, Tooltip } from 'antd';
import type { ColumnsType } from 'antd/es/table';
import type { JSX, ReactNode } from 'react';
import { useCallback, useMemo, useState } from 'react';
import { formatPct, truncateMiddle } from '../../lib/design-tokens';
import { isSafeHttpUrl } from '../../lib/visibility';
import { CitationTrace } from '../geo/citation-trace';
import {
  EngineChipList,
  SignalError,
  SignalSkeleton,
  SourceKindChip,
  TruncText,
} from '../geo/primitives';
import { EmptyState, Explain, Section } from '../ui';
import {
  computeFilteredCitationsView,
  filterObservationsByExcludedDomains,
  formatTraceRunOptionLabel,
  normalizeExcludedDomainsList,
  type CitationDomainMeta,
  type RankedCitationRow,
} from './visibility-citations-helpers';

export type { RankedCitationRow };

export type VisibilityCitationsTabProps = {
  citations: VisibilityCitationListResponse | null;
  citationsLoading: boolean;
  citationsError: string | null;
  sourceFilter?: CitationSourceKind;
  onSourceFilterChange: (kind: CitationSourceKind | undefined) => void;
  onRetryCitations: () => void;
  // Custom domain exclusion filter (#442)
  excludedDomains?: readonly string[];
  onExcludedDomainsChange?: (domains: string[]) => void;
  domainMetaLookup?: ReadonlyMap<string, CitationDomainMeta>;
  // Trace topology
  runs: readonly VisibilityRunRecord[];
  productLines?: readonly BrandProductLineDto[];
  activeMarket?: GeoMarket;
  traceRunId: string | null;
  onTraceRunChange: (runId: string) => void;
  traceObservations: readonly VisibilityObservationRecord[];
  traceLoading: boolean;
  onInspectObservationInRunsTab: (observationId: string) => void;
  // Fan-Out leaderboard
  opportunities: VisibilityOpportunitiesResponse | null;
  opportunitiesLoading: boolean;
  opportunitiesError: string | null;
  onRetryOpportunities: () => void;
  selectedFanOuts: readonly string[];
  onSelectedFanOutsChange: (next: string[]) => void;
  /** Optional M3 slot for per-citation counter button (data-testid="citation-counter-btn"). */
  renderCitationAction?: (row: RankedCitationRow) => ReactNode;
  /** Optional M3 slot for multi-selected Fan-Out cluster button (data-testid="fanout-cluster-btn"). */
  renderFanOutBatchAction?: (selectedQueries: readonly string[]) => ReactNode;
};

const EMPTY_EXCLUDED_DOMAINS: readonly string[] = [];

export function VisibilityCitationsTab({
  citations,
  citationsLoading,
  citationsError,
  sourceFilter,
  onSourceFilterChange,
  onRetryCitations,
  excludedDomains = EMPTY_EXCLUDED_DOMAINS,
  onExcludedDomainsChange,
  domainMetaLookup,
  runs,
  productLines,
  activeMarket = 'CN',
  traceRunId,
  onTraceRunChange,
  traceObservations,
  traceLoading,
  onInspectObservationInRunsTab,
  opportunities,
  opportunitiesLoading,
  opportunitiesError,
  onRetryOpportunities,
  selectedFanOuts,
  onSelectedFanOutsChange,
  renderCitationAction,
  renderFanOutBatchAction,
}: VisibilityCitationsTabProps): JSX.Element {
  const [fanOutExpanded, setFanOutExpanded] = useState(false);
  const isFanOutOpen = fanOutExpanded || selectedFanOuts.length > 0;

  const normalizedExcluded = useMemo(
    () => normalizeExcludedDomainsList(excludedDomains),
    [excludedDomains],
  );

  const productLineLabels = useMemo(() => {
    const map = new Map<string, string>();
    for (const line of productLines ?? []) {
      const label = resolveProductLineDisplayLabel(line, activeMarket);
      if (label) {
        map.set(line.id, label);
      }
    }
    return map;
  }, [activeMarket, productLines]);

  const filteredView = useMemo(
    () =>
      computeFilteredCitationsView({
        citations,
        excludedDomains: normalizedExcluded,
        domainMetaLookup,
      }),
    [citations, domainMetaLookup, normalizedExcluded],
  );

  const {
    effectiveBreakdown,
    totalAllSources,
    sourcePercentages,
    visibleDomains,
    visibleUrlRows: rankedUrlRows,
    domainOptions,
  } = filteredView;

  const filteredTraceObservations = useMemo(
    () => filterObservationsByExcludedDomains(traceObservations, normalizedExcluded),
    [normalizedExcluded, traceObservations],
  );

  const maxDomainCount = useMemo(
    () => visibleDomains.reduce((max, r) => Math.max(max, r.citationCount), 1),
    [visibleDomains],
  );

  const maxUrlCount = useMemo(
    () => rankedUrlRows.reduce((max, r) => Math.max(max, r.count), 1),
    [rankedUrlRows],
  );

  const handleExcludeSingleDomain = useCallback(
    (domain: string) => {
      if (!onExcludedDomainsChange) return;
      onExcludedDomainsChange(normalizeExcludedDomainsList([...normalizedExcluded, domain]));
    },
    [normalizedExcluded, onExcludedDomainsChange],
  );

  const handleExcludedSelectChange = useCallback(
    (values: string[]) => {
      if (!onExcludedDomainsChange) return;
      onExcludedDomainsChange(normalizeExcludedDomainsList(values));
    },
    [onExcludedDomainsChange],
  );

  const handleResetExcludedDomains = useCallback(() => {
    if (!onExcludedDomainsChange) return;
    onExcludedDomainsChange([]);
  }, [onExcludedDomainsChange]);

  const fanOutItems = useMemo(() => {
    const seen = new Set<string>();
    const deduped: VisibilityFanOutItem[] = [];
    for (const item of opportunities?.fanOutQueries ?? []) {
      const key = item.query.trim().toLowerCase();
      if (!key || seen.has(key)) continue;
      seen.add(key);
      deduped.push(item);
    }
    return deduped;
  }, [opportunities?.fanOutQueries]);

  const domainColumns: ColumnsType<VisibilityCitationSummaryItem> = useMemo(
    () => [
      {
        title: '域名',
        dataIndex: 'domain',
        key: 'domain',
        ellipsis: true,
        render: (domain: string) => (
          <span className="gm-mono gm-vis-domain-cell" title={domain}>
            {domain}
          </span>
        ),
      },
      {
        title: '类型',
        dataIndex: 'sourceKind',
        key: 'sourceKind',
        width: 112,
        render: (kind: CitationSourceKind) => <SourceKindChip kind={kind} />,
      },
      {
        title: '引用数',
        dataIndex: 'citationCount',
        key: 'citationCount',
        width: 110,
        render: (count: number) => (
          <div className="gm-count-bar-cell">
            <span className="gm-num">{count}</span>
            <div className="gm-vis-mini-bar">
              <div
                className="gm-vis-mini-bar-fill"
                style={{ width: `${Math.max(8, Math.round((count / maxDomainCount) * 100))}%` }}
              />
            </div>
          </div>
        ),
      },
      {
        title: '占比',
        key: 'share',
        width: 82,
        render: (_v, row) => {
          const pct =
            totalAllSources > 0 ? Math.round((row.citationCount / totalAllSources) * 1000) / 10 : 0;
          return <span className="gm-num">{formatPct(pct)}</span>;
        },
      },
      {
        title: '问题数',
        dataIndex: 'questionCount',
        key: 'questionCount',
        width: 84,
        render: (qCount: number) => <span className="gm-num">{qCount}</span>,
      },
      {
        title: '操作',
        key: 'actions',
        width: 88,
        render: (_v, row) =>
          onExcludedDomainsChange ? (
            <Tooltip title="排除此域名">
              <Button
                size="small"
                type="text"
                autoInsertSpace={false}
                data-testid={`exclude-domain-btn-${row.domain}`}
                aria-label={`排除 ${row.domain}`}
                onClick={() => handleExcludeSingleDomain(row.domain)}
              >
                排除
              </Button>
            </Tooltip>
          ) : (
            <span className="gm-vis-cite-link-muted">—</span>
          ),
      },
    ],
    [handleExcludeSingleDomain, maxDomainCount, onExcludedDomainsChange, totalAllSources],
  );

  const urlColumns: ColumnsType<RankedCitationRow> = useMemo(
    () => [
      {
        title: '信源页面',
        key: 'url',
        ellipsis: true,
        render: (_v, row) => {
          const safe = isSafeHttpUrl(row.url);
          const displayUrl = truncateMiddle(row.url, 48);
          return (
            <div className="gm-vis-cite-cell">
              <div className="gm-clamp-1 gm-vis-cite-title">{row.title || row.domain}</div>
              {safe ? (
                <a
                  href={row.url}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="gm-mono gm-vis-cite-link"
                >
                  {displayUrl}
                </a>
              ) : (
                <span className="gm-mono gm-vis-cite-link-muted">{displayUrl}</span>
              )}
            </div>
          );
        },
      },
      {
        title: '类型',
        dataIndex: 'sourceKind',
        key: 'sourceKind',
        width: 112,
        render: (kind: CitationSourceKind) => <SourceKindChip kind={kind} />,
      },
      {
        title: '引用数',
        dataIndex: 'count',
        key: 'count',
        width: 100,
        render: (count: number) => (
          <div className="gm-count-bar-cell">
            <span className="gm-num">{count}</span>
            <div className="gm-vis-mini-bar">
              <div
                className="gm-vis-mini-bar-fill"
                style={{ width: `${Math.max(8, Math.round((count / maxUrlCount) * 100))}%` }}
              />
            </div>
          </div>
        ),
      },
      {
        title: '问题数',
        dataIndex: 'questionCount',
        key: 'questionCount',
        width: 96,
        render: (qCount: number) => <span className="gm-num">{qCount}</span>,
      },
      {
        title: '操作',
        key: 'actions',
        width: 192,
        render: (_v, row) => {
          const allowCounter =
            Boolean(renderCitationAction) &&
            row.sourceKind !== 'OWNED' &&
            isSafeHttpUrl(row.url) &&
            !isNonCounterableCitationUrl(row.url);
          return (
            <div className="gm-vis-cite-actions">
              {allowCounter && renderCitationAction ? renderCitationAction(row) : null}
              {isSafeHttpUrl(row.url) ? (
                <a
                  href={row.url}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="gm-vis-ext-link"
                >
                  打开原页
                </a>
              ) : (
                <span className="gm-vis-cite-link-muted">—</span>
              )}
            </div>
          );
        },
      },
    ],
    [maxUrlCount, renderCitationAction],
  );

  const toggleFanOut = useCallback(
    (query: string) => {
      if (selectedFanOuts.includes(query)) {
        onSelectedFanOutsChange(selectedFanOuts.filter((q) => q !== query));
      } else {
        onSelectedFanOutsChange([...selectedFanOuts, query]);
      }
    },
    [onSelectedFanOutsChange, selectedFanOuts],
  );

  const fanOutColumns: ColumnsType<VisibilityFanOutItem> = useMemo(
    () => [
      {
        title: '',
        key: 'select',
        width: 40,
        render: (_v, item) => (
          <Checkbox
            aria-label={`选择拆解词-${item.query}`}
            checked={selectedFanOuts.includes(item.query)}
            onChange={() => toggleFanOut(item.query)}
          />
        ),
      },
      {
        title: '拆解词',
        dataIndex: 'query',
        key: 'query',
        render: (query: string) => <TruncText text={query} lines={2} />,
      },
      {
        title: '频次',
        dataIndex: 'frequency',
        key: 'frequency',
        width: 60,
        render: (freq: number) => <span className="gm-num">{freq}</span>,
      },
      {
        title: '提及率',
        dataIndex: 'brandMentionedPct',
        key: 'brandMentionedPct',
        width: 112,
        render: (pct: number | undefined) => {
          const safePct = typeof pct === 'number' && Number.isFinite(pct) ? pct : 0;
          return (
            <div className="gm-vis-cov-cell">
              <span className="gm-num">{formatPct(safePct)}</span>
              <div className="gm-cov-mini-bar">
                <div
                  className="gm-vis-mini-bar-fill"
                  style={{ width: `${Math.max(0, Math.min(100, safePct))}%` }}
                />
              </div>
            </div>
          );
        },
      },
      {
        title: '引擎',
        dataIndex: 'engines',
        key: 'engines',
        width: 176,
        render: (engines) => <EngineChipList engines={engines} max={2} />,
      },
      {
        title: '来源问题',
        dataIndex: 'sourcePrompts',
        key: 'sourcePrompts',
        width: 162,
        render: (prompts: string[]) => <TruncText text={prompts[0] ?? '—'} lines={1} />,
      },
    ],
    [selectedFanOuts, toggleFanOut],
  );

  return (
    <div className="gm-vis-tab-stack">
      {normalizedExcluded.length > 0 ? (
        <div className="gm-vis-exclude-banner" role="status" data-testid="citations-exclude-banner">
          <div className="gm-vis-exclude-banner-left">
            <span className="gm-vis-exclude-banner-text">
              已排除 <strong className="gm-num">{normalizedExcluded.length}</strong> 个域名
            </span>
            <Explain text="当前视图下的信源分类数量、占比、拓扑图与高频列表均已实时剔除所选域名，点击重置可恢复全量统计口径。" />
          </div>
          {onExcludedDomainsChange ? (
            <Button
              size="small"
              type="link"
              autoInsertSpace={false}
              data-testid="citations-exclude-reset"
              onClick={handleResetExcludedDomains}
            >
              一键重置
            </Button>
          ) : null}
        </div>
      ) : null}

      {/* 1. Citation Source Kind Filter Pills + Exclude Domain Filter + CitationTrace Topology */}
      <Section
        variant="card"
        title="信源拓扑"
        actions={
          <div className="gm-vis-fanout-bar">
            <Explain text="识别自有官网、竞品官网、电商平台、社媒社区与权威评测媒体分布；支持即时排除噪点域名重算占比。" />
            {runs.length > 1 ? (
              <select
                aria-label="选择用于拓扑展示的监测任务"
                className="gm-vis-native-select"
                value={traceRunId ?? ''}
                onChange={(e) => onTraceRunChange(e.target.value)}
              >
                {runs.map((r) => (
                  <option key={r.id} value={r.id}>
                    {formatTraceRunOptionLabel(r, productLineLabels)}
                  </option>
                ))}
              </select>
            ) : null}
          </div>
        }
      >
        <div className="gm-vis-source-pills" role="group" aria-label="按信源类型筛选">
          <button
            type="button"
            data-testid="citation-filter-ALL"
            className={`gm-source-pill-btn${!sourceFilter ? ' gm-source-pill-btn-active' : ''}`}
            onClick={() => onSourceFilterChange(undefined)}
          >
            <span>全部</span>
            <span className="gm-num">{totalAllSources}</span>
          </button>
          {CITATION_SOURCE_KINDS.map((kind) => {
            const count = effectiveBreakdown[kind] ?? 0;
            const pct = sourcePercentages[kind] ?? 0;
            return (
              <button
                key={kind}
                type="button"
                data-testid={`citation-filter-${kind}`}
                className={`gm-source-pill-btn${
                  sourceFilter === kind ? ' gm-source-pill-btn-active' : ''
                }`}
                onClick={() => onSourceFilterChange(sourceFilter === kind ? undefined : kind)}
              >
                <SourceKindChip kind={kind} />
                <span className="gm-num">{count}</span>
                {totalAllSources > 0 ? (
                  <span className="gm-num gm-source-pill-pct">{formatPct(pct)}</span>
                ) : null}
              </button>
            );
          })}
        </div>

        {onExcludedDomainsChange ? (
          <div className="gm-vis-exclude-toolbar">
            <span className="gm-vis-exclude-label">排除域名</span>
            <Select<string[]>
              mode="tags"
              size="small"
              allowClear
              className="gm-vis-exclude-select"
              data-testid="citations-exclude-select"
              aria-label="排除域名"
              placeholder="选择或输入要排除的域名"
              value={normalizedExcluded}
              options={domainOptions}
              maxTagCount="responsive"
              tokenSeparators={[',', ' ']}
              onChange={handleExcludedSelectChange}
            />
          </div>
        ) : null}

        <div className="gm-vis-trace-box">
          <CitationTrace
            observations={filteredTraceObservations}
            loading={traceLoading}
            onSelectObservation={onInspectObservationInRunsTab}
          />
        </div>
      </Section>

      {/* 2. High-Frequency Domains Table with one-click exclude (#442) */}
      <Section
        variant="card"
        title="高频域名"
        actions={
          <div className="gm-vis-fanout-bar">
            <Explain text="按被引用频次聚合展示信源域名，点击行内「排除」可立即从当前视图剔除并重算来源占比。" />
            {sourceFilter ? (
              <Button size="small" onClick={() => onSourceFilterChange(undefined)}>
                清除筛选
              </Button>
            ) : null}
          </div>
        }
      >
        {citationsError ? (
          <SignalError message={citationsError} onRetry={onRetryCitations} />
        ) : citationsLoading && !citations ? (
          <SignalSkeleton variant="row" rows={4} />
        ) : visibleDomains.length === 0 ? (
          <EmptyState
            size="compact"
            title="暂无域名"
            description="当 AI 引擎返回可核验的参考链接时，将在此展示高频引用域名分布"
          />
        ) : (
          <div className="gm-vis-table-wrap" data-testid="citations-domains-table">
            <Table<VisibilityCitationSummaryItem>
              rowKey="domain"
              size="small"
              tableLayout="fixed"
              loading={citationsLoading}
              columns={domainColumns}
              dataSource={visibleDomains}
              pagination={{ pageSize: 10, hideOnSinglePage: true }}
            />
          </div>
        )}
      </Section>

      {/* 3. Ranked High-Citation URLs Table */}
      <Section
        variant="card"
        title="高频页面"
        actions={
          <div className="gm-vis-fanout-bar">
            <Explain text="按被引用频次排序；修改品牌竞品域名后即时生效重分类。" />
            {sourceFilter ? (
              <Button size="small" onClick={() => onSourceFilterChange(undefined)}>
                清除筛选
              </Button>
            ) : null}
          </div>
        }
      >
        {citationsError ? (
          <SignalError message={citationsError} onRetry={onRetryCitations} />
        ) : citationsLoading && !citations ? (
          <SignalSkeleton variant="row" rows={5} />
        ) : rankedUrlRows.length === 0 ? (
          <EmptyState
            size="compact"
            title="暂无页面"
            description="当 AI 引擎返回可核验的参考链接时，将在此展示高频引用页面与阵地归类"
          />
        ) : (
          <div className="gm-vis-table-wrap">
            <Table<RankedCitationRow>
              rowKey="key"
              size="small"
              tableLayout="fixed"
              loading={citationsLoading}
              columns={urlColumns}
              dataSource={rankedUrlRows}
              pagination={{ pageSize: 10, hideOnSinglePage: true }}
            />
          </div>
        )}
      </Section>

      {/* 3.5 Separate Google Shopping Card Exposure dimension (deduped by productid, #450) */}
      {citations?.shoppingExposure && citations.shoppingExposure.uniqueProducts > 0 ? (
        <Section
          variant="card"
          title="商品卡"
          data-testid="citations-shopping-exposure"
          actions={
            <div className="gm-vis-fanout-bar">
              <span className="gm-num gm-vis-count-muted" data-testid="shopping-exposure-summary">
                去重商品 {citations.shoppingExposure.uniqueProducts} · 独立曝光{' '}
                {citations.shoppingExposure.dedupedExposures} 次
                {citations.shoppingExposure.rawCardCount >
                citations.shoppingExposure.dedupedExposures
                  ? `（原 ${citations.shoppingExposure.rawCardCount} 次）`
                  : ''}
              </span>
              <Explain text="Google Shopping 内嵌商品卡已从内容信源分母剔除，并按商品 ID 在单条回答内去重统计独立商品曝光（不支持反制重写）。" />
            </div>
          }
        >
          <div className="gm-vis-shopping-list">
            <div className="gm-vis-shopping-head">
              <span>商品</span>
              <span>覆盖观测</span>
              <span>问题数</span>
              <span>操作</span>
            </div>
            {citations.shoppingExposure.items.map((item) => {
              const displayTitle = cleanShoppingCardTitle(item.title) ?? item.title;
              return (
                <div
                  key={item.productKey}
                  className="gm-vis-shopping-row"
                  data-testid={`shopping-exposure-item-${item.productId ?? item.productKey}`}
                >
                  <div className="gm-vis-shopping-main">
                    <span className="gm-clamp-1 gm-vis-shopping-title" title={displayTitle}>
                      {displayTitle}
                    </span>
                    {item.productId ? (
                      <span className="gm-mono gm-vis-shopping-pid">ID {item.productId}</span>
                    ) : null}
                  </div>
                  <span className="gm-num gm-vis-shopping-metric">
                    {item.observationCount}
                    {item.rawAppearances > item.observationCount ? (
                      <span className="gm-vis-shopping-raw">（原 {item.rawAppearances}）</span>
                    ) : null}
                  </span>
                  <span className="gm-num gm-vis-shopping-metric">{item.questionCount}</span>
                  <div className="gm-vis-shopping-actions">
                    {isSafeHttpUrl(item.url) ? (
                      <a
                        href={item.url}
                        target="_blank"
                        rel="noopener noreferrer"
                        className="gm-vis-ext-link"
                      >
                        查看商品
                      </a>
                    ) : (
                      <span className="gm-vis-cite-link-muted">—</span>
                    )}
                  </div>
                </div>
              );
            })}
          </div>
        </Section>
      ) : null}

      {/* 4. Deduplicated Query Fan-Out Leaderboard (Y32 collapsed by default) */}
      <Section
        variant="card"
        title="追问词"
        actions={
          <div className="gm-vis-fanout-bar">
            {!isFanOutOpen ? (
              <span className="gm-num gm-vis-count-muted">{fanOutItems.length} 词</span>
            ) : null}
            {isFanOutOpen && selectedFanOuts.length > 0 ? (
              <>
                <span className="gm-vis-fanout-count">
                  已选 <strong className="gm-num">{selectedFanOuts.length}</strong> 词
                </span>
                {renderFanOutBatchAction ? renderFanOutBatchAction(selectedFanOuts) : null}
                <Button
                  size="small"
                  autoInsertSpace={false}
                  onClick={() => onSelectedFanOutsChange([])}
                >
                  清空
                </Button>
              </>
            ) : null}
            <Explain text="AI 回答前自动延伸搜索的子问题关键词；已按分号/换行自动去重，可多选用于后续专题内容规划。" />
            <Button
              size="small"
              type="text"
              autoInsertSpace={false}
              data-testid="citations-fanout-toggle"
              aria-expanded={isFanOutOpen}
              onClick={() => setFanOutExpanded((v) => !v)}
            >
              {isFanOutOpen ? '收起' : '展开'}
            </Button>
          </div>
        }
      >
        {isFanOutOpen ? (
          opportunitiesError ? (
            <SignalError message={opportunitiesError} onRetry={onRetryOpportunities} />
          ) : opportunitiesLoading && !opportunities ? (
            <SignalSkeleton variant="row" rows={5} />
          ) : fanOutItems.length === 0 ? (
            <EmptyState
              size="compact"
              title="暂无拆解"
              description="完成支持联网搜索的监测任务后，这里将聚合展示 AI 搜索引擎拆解出的高频子词"
            />
          ) : (
            <div className="gm-vis-table-wrap">
              <Table<VisibilityFanOutItem>
                rowKey="query"
                size="small"
                tableLayout="fixed"
                loading={opportunitiesLoading}
                columns={fanOutColumns}
                dataSource={fanOutItems}
                pagination={{ pageSize: 10, hideOnSinglePage: true }}
              />
            </div>
          )
        ) : null}
      </Section>
    </div>
  );
}
