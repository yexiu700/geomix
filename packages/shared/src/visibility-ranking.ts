// Portions adapted from elmohq/elmo (https://github.com/elmohq/elmo), Copyright (c) 2026 Blue Whale Software, LLC, MIT License.

import {
  type SubjectMentionOptions,
  type TrackedSubject,
  wholeWordPattern,
} from './visibility-constants';
import {
  collectSubjectTerms,
  findQuestionEchoIntroEnd,
  isReferenceOnlyMentionContext,
  MARKDOWN_TABLE_ROW_RE,
  splitSentenceSpans,
} from './visibility-mentions';
import {
  extractStructuredRecommendationItems,
  type StructuredListItem,
  type StructuredListItemKind,
} from './visibility-structured-parser';

export type StructuredSubjectMatch = {
  subjectKey: string;
  structuredRank: number | null;
  matchedItemOffset: number | null;
  matchedItemPassage: string | null;
};

function subjectMatchesText(
  text: string,
  patterns: readonly RegExp[],
  options?: { excludeReferenceAnchors?: boolean; promptText?: string },
): boolean {
  if (!text) return false;
  const excludeRefs = options?.excludeReferenceAnchors !== false;
  for (const pattern of patterns) {
    pattern.lastIndex = 0;
    for (const match of text.matchAll(pattern)) {
      if (typeof match.index !== 'number') continue;
      if (
        excludeRefs &&
        isReferenceOnlyMentionContext(
          text,
          match.index,
          match.index + match[0].length,
          options?.promptText,
        )
      ) {
        continue;
      }
      return true;
    }
  }
  return false;
}

const NON_RECOMMENDATION_SORT_CONTEXT_RE =
  /按价格(?:从低到高|从高到低|升序|降序|排序)|价格(?:从低到高|升序|由低到高)|按(?:字母|时间|发布时间|上市时间)排序|sorted\s+by\s+(?:price|alphabetical|release\s+date)|lowest\s+to\s+highest/iu;

const CONCLUSION_RECOMMENDATION_CONTEXT_RE =
  /最终(?:选购)?结论|选购(?:结论|建议)|推荐(?:结论|顺位|排序|首选)|综合推荐|总结(?:推荐|建议)?|final\s+verdict|overall\s+recommendation|top\s+picks?|buying\s+verdict/iu;

const EXPLICIT_TOP_PICK_CUE_RE =
  /#1\s*(?:首选推荐|推荐|首选|pick|choice)?|综合最优选|首选推荐|第一推荐|top\s*1\s*(?:pick|choice|推荐)?|overall\s+(?:best|winner)|best\s+overall|top\s+pick/iu;

type SelectedRecommendationBlock = {
  blockItems: StructuredListItem[];
  semanticPriority: number;
  headerMatches: number;
  totalMatches: number;
  kindWeight: number;
  startOffset: number;
  matches: Map<string, StructuredSubjectMatch>;
};

function selectPrimaryRecommendationBlock(
  text: string,
  subjects: ReadonlyArray<{ key: string; subject: TrackedSubject }>,
  options?: SubjectMentionOptions,
): {
  bestBlock: SelectedRecommendationBlock | null;
  topOrderedBlock: { blockItems: StructuredListItem[]; semanticPriority: number } | null;
  introEnd: number;
} {
  const introEnd =
    options?.excludeQuestionEchoIntro === false
      ? 0
      : findQuestionEchoIntroEnd(text, options?.promptText);
  const allItems = extractStructuredRecommendationItems(text).filter(
    (item) => item.startOffset >= introEnd,
  );

  const compiledSubjects = subjects.map(({ key, subject }) => ({
    key,
    patterns: collectSubjectTerms(subject).map((term) => wholeWordPattern(term)),
  }));

  const blocks = new Map<number, StructuredListItem[]>();
  for (const item of allItems) {
    const list = blocks.get(item.blockId);
    if (list) list.push(item);
    else blocks.set(item.blockId, [item]);
  }

  const kindPriority: Record<StructuredListItemKind, number> = {
    ordered: 3,
    heading: 2,
    bullet: 1,
  };

  let bestBlock: SelectedRecommendationBlock | null = null;
  let topOrderedBlock: { blockItems: StructuredListItem[]; semanticPriority: number } | null = null;

  for (const blockItems of blocks.values()) {
    const first = blockItems[0];
    if (!first) continue;
    const isCandidate =
      blockItems.length >= 2 ||
      (first.kind === 'ordered' && first.explicitRank !== null && first.explicitRank >= 1);
    if (!isCandidate) continue;

    const leadContext = text.slice(Math.max(introEnd, first.startOffset - 120), first.startOffset);
    const blockHasTopPickCue = blockItems.some((item) =>
      EXPLICIT_TOP_PICK_CUE_RE.test(item.bodyText),
    );
    const isPriceOrAlphaSorted = NON_RECOMMENDATION_SORT_CONTEXT_RE.test(leadContext);
    const isConclusionBlock = CONCLUSION_RECOMMENDATION_CONTEXT_RE.test(leadContext);
    let semanticPriority = 0;
    if (isPriceOrAlphaSorted && !blockHasTopPickCue) {
      semanticPriority = -1;
    } else if (isConclusionBlock || blockHasTopPickCue) {
      semanticPriority = 1;
    }

    if (
      first.kind === 'ordered' &&
      blockItems.length >= 2 &&
      semanticPriority >= 0 &&
      (!topOrderedBlock || semanticPriority > topOrderedBlock.semanticPriority)
    ) {
      topOrderedBlock = { blockItems, semanticPriority };
    }

    const blockMatches = new Map<string, StructuredSubjectMatch>();
    let headerMatches = 0;
    const matchOpts = {
      excludeReferenceAnchors: options?.excludeReferenceAnchors,
      promptText: options?.promptText,
    };

    // Pass 1: headerText match (highest precision, immune to item #1 body cross-references)
    for (const subj of compiledSubjects) {
      for (const item of blockItems) {
        if (subjectMatchesText(item.headerText, subj.patterns, matchOpts)) {
          headerMatches += 1;
          blockMatches.set(subj.key, {
            subjectKey: subj.key,
            structuredRank: Math.max(1, item.explicitRank ?? item.ordinal),
            matchedItemOffset: item.startOffset,
            matchedItemPassage: item.bodyText.replace(/\s+/g, ' ').trim().slice(0, 240) || null,
          });
          break;
        }
      }
    }

    // Pass 2: bodyText fallback for subjects not matched in any item header
    for (const subj of compiledSubjects) {
      if (blockMatches.has(subj.key)) continue;
      for (const item of blockItems) {
        if (subjectMatchesText(item.bodyText, subj.patterns, matchOpts)) {
          blockMatches.set(subj.key, {
            subjectKey: subj.key,
            structuredRank: Math.max(1, item.explicitRank ?? item.ordinal),
            matchedItemOffset: item.startOffset,
            matchedItemPassage: item.bodyText.replace(/\s+/g, ' ').trim().slice(0, 240) || null,
          });
          break;
        }
      }
    }

    if (blockMatches.size === 0) continue;

    const candidate: SelectedRecommendationBlock = {
      blockItems,
      semanticPriority,
      headerMatches,
      totalMatches: blockMatches.size,
      kindWeight: kindPriority[first.kind],
      startOffset: first.startOffset,
      matches: blockMatches,
    };

    if (
      !bestBlock ||
      candidate.semanticPriority > bestBlock.semanticPriority ||
      (candidate.semanticPriority === bestBlock.semanticPriority &&
        candidate.headerMatches > bestBlock.headerMatches) ||
      (candidate.semanticPriority === bestBlock.semanticPriority &&
        candidate.headerMatches === bestBlock.headerMatches &&
        candidate.totalMatches > bestBlock.totalMatches) ||
      (candidate.semanticPriority === bestBlock.semanticPriority &&
        candidate.headerMatches === bestBlock.headerMatches &&
        candidate.totalMatches === bestBlock.totalMatches &&
        candidate.kindWeight > bestBlock.kindWeight) ||
      (candidate.semanticPriority === bestBlock.semanticPriority &&
        candidate.headerMatches === bestBlock.headerMatches &&
        candidate.totalMatches === bestBlock.totalMatches &&
        candidate.kindWeight === bestBlock.kindWeight &&
        candidate.startOffset < bestBlock.startOffset)
    ) {
      bestBlock = candidate;
    }
  }

  return { bestBlock, topOrderedBlock, introEnd };
}

/**
 * 在有序列表 / Markdown 标题 / 项目符号推荐清单及明确选购结论中解析各追踪对象的结构化顺位。
 * 优先按推荐结论块与条目头部（headerText）匹配，避免价格升序表或第 #1 条正文中顺带提及我方品牌时抢占顺位。
 */
export function resolveStructuredSubjectRanks(
  text: string,
  subjects: ReadonlyArray<{ key: string; subject: TrackedSubject }>,
  options?: SubjectMentionOptions,
): Map<string, StructuredSubjectMatch> {
  const result = new Map<string, StructuredSubjectMatch>();
  if (typeof text !== 'string' || !text.trim() || subjects.length === 0) return result;

  const { bestBlock, introEnd } = selectPrimaryRecommendationBlock(text, subjects, options);
  if (bestBlock) {
    return bestBlock.matches;
  }

  const compiledSubjects = subjects.map(({ key, subject }) => ({
    key,
    patterns: collectSubjectTerms(subject).map((term) => wholeWordPattern(term)),
  }));
  const matchOpts = {
    excludeReferenceAnchors: options?.excludeReferenceAnchors,
    promptText: options?.promptText,
  };

  // Fallback for prose-only verdict (e.g. price-sorted Markdown table followed by a conclusion paragraph
  // declaring a single subject as "#1 首选推荐" or "综合最优选" without an ordered list)
  const bodyAfterIntro = text.slice(introEnd);
  const sentences = splitSentenceSpans(bodyAfterIntro);
  for (let i = sentences.length - 1; i >= 0; i -= 1) {
    const seg = sentences[i]!;
    const snippet = seg.text.trim();
    if (!snippet || MARKDOWN_TABLE_ROW_RE.test(snippet)) continue;
    if (!EXPLICIT_TOP_PICK_CUE_RE.test(snippet)) continue;
    const matchedInSentence = compiledSubjects.filter((subj) =>
      subjectMatchesText(snippet, subj.patterns, matchOpts),
    );
    if (matchedInSentence.length === 1) {
      const winner = matchedInSentence[0]!;
      result.set(winner.key, {
        subjectKey: winner.key,
        structuredRank: 1,
        matchedItemOffset: introEnd + seg.start,
        matchedItemPassage: snippet.replace(/\s+/g, ' ').trim().slice(0, 240) || null,
      });
      break;
    }
  }

  return result;
}

const GENERIC_DISCOVERED_HEADING_RE =
  /^(?:summary|conclusion|verdict|final\s+verdict|pros|cons|pros\s+(?:&|and)\s+cons|faq|faqs|frequently\s+asked\s+questions|comparison|comparison\s+table|buying\s+guide|how\s+to\s+choose|methodology|introduction|intro|overview|final\s+thoughts|key\s+takeaways|price|pricing|features|specs|specifications|best\s+overall|runner[\s-]up|honorable\s+mentions?|alternatives?|recommendations?|top\s+picks?|our\s+pick|bottom\s+line|what\s+to\s+look\s+for|who\s+should\s+buy|总结|结论|最终结论|优缺点|对比|对比表|选购建议|选购指南|常见问题|价格|参数|规格|评测|综合评价|推荐理由|适用人群)$/iu;

function cleanDiscoveredCandidateName(rawHeader: string): string | null {
  const cleaned = rawHeader
    .replace(/\*\*|__|`/g, '')
    .replace(/^#?\d{1,2}[.)、:]?\s*/, '')
    .replace(/\s*\([^)]{0,80}\)\s*$/g, '')
    .replace(/\s*（[^）]{0,80}）\s*$/g, '')
    .replace(/\s*\[[^\]]{0,40}\]\s*$/g, '')
    .replace(/\s*[-—–|]\s*(?:\$|¥|€|£)\s*\d[\d,.]*.*$/i, '')
    .replace(/\s+(?:for|at|around|under)\s+(?:\$|¥|€|£)\d[\d,.]*.*$/i, '')
    .replace(/\s+/g, ' ')
    .trim();

  if (!cleaned) return null;
  if (cleaned.length < 2 || cleaned.length > 60) return null;
  if (/^\d+(?:\.\d+)?$/.test(cleaned)) return null;
  if (GENERIC_DISCOVERED_HEADING_RE.test(cleaned)) return null;
  return cleaned;
}

export type DiscoveredStructuredCompetitor = {
  name: string;
  position: number;
  firstMention: number;
  passage: string;
};

/**
 * 从主要推荐清单中识别未被用户配置的新发现竞品及真实绝对顺位（#456），
 * 防止未配置竞品被直接丢弃后导致后续品牌顺位被前移篡改。
 */
export function extractDiscoveredStructuredCompetitors(
  text: string,
  trackedSubjects: ReadonlyArray<TrackedSubject>,
  options?: SubjectMentionOptions,
): DiscoveredStructuredCompetitor[] {
  if (typeof text !== 'string' || !text.trim()) return [];
  const subjects = trackedSubjects.map((subject, idx) => ({
    key: `subj_${idx}`,
    subject,
  }));
  const { bestBlock, topOrderedBlock } = selectPrimaryRecommendationBlock(text, subjects, options);
  const blockItems = bestBlock?.blockItems ?? topOrderedBlock?.blockItems;
  if (!blockItems || blockItems.length === 0) return [];
  const firstKind = blockItems[0]?.kind;
  const semanticPriority = bestBlock?.semanticPriority ?? topOrderedBlock?.semanticPriority ?? 0;
  if (semanticPriority < 0) return [];
  if (!bestBlock && firstKind !== 'ordered') return [];

  const compiledTracked = trackedSubjects.map((subject) =>
    collectSubjectTerms(subject).map((term) => wholeWordPattern(term)),
  );
  const matchOpts = {
    excludeReferenceAnchors: options?.excludeReferenceAnchors,
    promptText: options?.promptText,
  };

  const seenNames = new Set<string>();
  const discovered: DiscoveredStructuredCompetitor[] = [];

  for (const item of blockItems) {
    const position = Math.max(1, item.explicitRank ?? item.ordinal);
    const matchesTracked = compiledTracked.some((patterns) =>
      subjectMatchesText(item.headerText, patterns, matchOpts),
    );
    if (matchesTracked) continue;

    const candidateName = cleanDiscoveredCandidateName(item.headerText);
    if (!candidateName) continue;
    const alsoMatchesBodyTracked = compiledTracked.some((patterns) =>
      subjectMatchesText(candidateName, patterns, { excludeReferenceAnchors: false }),
    );
    if (alsoMatchesBodyTracked) continue;

    const key = candidateName.toLowerCase();
    if (seenNames.has(key)) continue;
    seenNames.add(key);

    discovered.push({
      name: candidateName,
      position,
      firstMention: item.startOffset,
      passage: item.bodyText.replace(/\s+/g, ' ').trim().slice(0, 240),
    });
  }

  return discovered;
}

export type RankedSubjectInput = {
  name: string;
  mentioned: boolean;
  firstMention: number | null;
  structuredRank?: number | null;
};

export type RankedSubjectResult<T extends RankedSubjectInput = RankedSubjectInput> = T & {
  position: number | null;
};

function isValidStructuredRank(value: number | null | undefined): value is number {
  return typeof value === 'number' && Number.isFinite(value) && value >= 1;
}

/**
 * 优先按有序列表/标题的结构化顺位（structuredRank），否则按首次提及偏移量赋予 1-based 推荐顺位（1, 2, 3...）。
 * 保留原文列表中未配置竞品占据的真实绝对顺位空槽（#456），未命中的对象顺位固定为 null，返回数组保持输入顺序。
 */
export function rankTrackedSubjects<T extends RankedSubjectInput>(
  subjects: readonly T[],
  options?: {
    occupiedRanks?: ReadonlySet<number>;
    minUnrankedPosition?: number;
    allowOffsetFallback?: boolean;
  },
): Array<RankedSubjectResult<T>> {
  const occupied = options?.occupiedRanks;
  const allowOffsetFallback = options?.allowOffsetFallback ?? true;
  const minUnranked =
    typeof options?.minUnrankedPosition === 'number' && options.minUnrankedPosition >= 1
      ? Math.floor(options.minUnrankedPosition)
      : 1;

  const mentioned = subjects
    .map((subject, idx) => ({ subject, idx }))
    .filter((entry) => entry.subject.mentioned);

  const hasAnyStructuredRank = mentioned.some((entry) =>
    isValidStructuredRank(entry.subject.structuredRank),
  );

  const positionByIndex = new Map<number, number>();

  if (!hasAnyStructuredRank) {
    if (!allowOffsetFallback) {
      return subjects.map((subject) => ({
        ...subject,
        position: null,
      }));
    }
    mentioned.sort((left, right) => {
      const leftOffset = left.subject.firstMention ?? Number.MAX_SAFE_INTEGER;
      const rightOffset = right.subject.firstMention ?? Number.MAX_SAFE_INTEGER;
      if (leftOffset !== rightOffset) return leftOffset - rightOffset;
      return left.idx - right.idx;
    });

    let nextPos = minUnranked;
    for (const entry of mentioned) {
      while (occupied?.has(nextPos)) {
        nextPos += 1;
      }
      positionByIndex.set(entry.idx, nextPos);
      nextPos += 1;
    }
  } else {
    mentioned.sort((left, right) => {
      const leftHas = isValidStructuredRank(left.subject.structuredRank);
      const rightHas = isValidStructuredRank(right.subject.structuredRank);
      if (leftHas !== rightHas) return leftHas ? -1 : 1;
      if (leftHas && rightHas) {
        const lRank = Math.floor(left.subject.structuredRank as number);
        const rRank = Math.floor(right.subject.structuredRank as number);
        if (lRank !== rRank) return lRank - rRank;
      }
      const leftOffset = left.subject.firstMention ?? Number.MAX_SAFE_INTEGER;
      const rightOffset = right.subject.firstMention ?? Number.MAX_SAFE_INTEGER;
      if (leftOffset !== rightOffset) return leftOffset - rightOffset;
      return left.idx - right.idx;
    });

    let lastPos = 0;
    for (const entry of mentioned) {
      const rank = entry.subject.structuredRank;
      let pos: number;
      if (isValidStructuredRank(rank)) {
        pos = Math.max(Math.floor(rank), lastPos + 1);
      } else {
        pos = Math.max(lastPos + 1, minUnranked);
        while (occupied?.has(pos)) {
          pos += 1;
        }
      }
      positionByIndex.set(entry.idx, pos);
      lastPos = pos;
    }
  }

  return subjects.map((subject, idx) => ({
    ...subject,
    position: subject.mentioned ? (positionByIndex.get(idx) ?? null) : null,
  }));
}
