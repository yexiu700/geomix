// Portions adapted from elmohq/elmo (https://github.com/elmohq/elmo), Copyright (c) 2026 Blue Whale Software, LLC, MIT License.

const CN_NUMERAL_TO_RANK: Record<string, number> = {
  一: 1,
  二: 2,
  三: 3,
  四: 4,
  五: 5,
  六: 6,
  七: 7,
  八: 8,
  九: 9,
  十: 10,
  十一: 11,
  十二: 12,
  十三: 13,
  十四: 14,
  十五: 15,
  十六: 16,
  十七: 17,
  十八: 18,
  十九: 19,
  二十: 20,
};

export type StructuredListItemKind = 'ordered' | 'heading' | 'bullet';

export type StructuredListItem = {
  kind: StructuredListItemKind;
  blockId: number;
  explicitRank: number | null;
  ordinal: number;
  startOffset: number;
  endOffset: number;
  headerText: string;
  headerStartOffset: number;
  headerEndOffset: number;
  bodyText: string;
};

// Bounded prefix patterns applied only to line.slice(0, 240) — strictly O(1) per line, O(N) total.
const HEADING_NUMBERED_LINE =
  /^[ \t]{0,4}(#{1,4})[ \t]+(?:\*\*|__)?(\d{1,2})(?:[.)](?:\*\*|__)?[ \t]+|[、）](?:\*\*|__)?[ \t]*)(.+)$/u;

const BOLD_NUMBERED_LINE =
  /^[ \t]{0,4}(?:\*\*|__)(\d{1,2})(?:[.)](?:\*\*|__)?[ \t]+|[、）](?:\*\*|__)?[ \t]*)(.+)$/u;

const PLAIN_NUMBERED_LINE = /^[ \t]{0,4}(\d{1,2})(?:[.)][ \t]+|[、）][ \t]*)(.+)$/u;

const PAREN_NUMBERED_LINE = /^[ \t]{0,4}[(（\[](\d{1,2})[)）\]][ \t]*(.+)$/u;

const CN_NUMERAL_LINE =
  /^[ \t]{0,4}(?:#{1,4}[ \t]+)?(?:\*\*|__)?([一二三四五六七八九十]{1,2})[、.．](?:\*\*|__)?[ \t]*(.+)$/u;

const ORDINAL_RANK_LINE =
  /^[ \t]{0,4}(?:(?:#{1,4}|[-*•▪▸])[ \t]+)?(?:\*\*|__)?(?:第([1-9]\d?|[一二三四五六七八九十]{1,2})[位名款个]?|top[ \t]{0,2}([1-9]\d?)|#([1-9]\d?))(?:[ \t]{0,2}(?:首选推荐|优先推荐|推荐|首选|备选方案|备选|次选|综合最优选|最优选|pick|choice|overall|recommendation))?(?:\*\*|__)?(?:[：:.\-—][ \t]*|[ \t]+)(.+)$/iu;

const MARKDOWN_HEADING_LINE = /^[ \t]{0,4}(#{2,4})[ \t]+(.+)$/u;

const BULLET_LINE = /^[ \t]{0,4}[-*•▪▸][ \t]+(.+)$/u;

function parseRankToken(raw: string): number | null {
  const cn = CN_NUMERAL_TO_RANK[raw];
  if (typeof cn === 'number') return cn;
  const num = Number(raw);
  if (Number.isInteger(num) && num >= 1 && num <= 20) return num;
  return null;
}

const LEADING_AWARD_HEADER_PREFIX_RE =
  /^(?:(?:best|top|most|great)\s+(?:overall|budget|value|portable|gaming|large|small|compact|premium|affordable|mid[\s-]?range|entry[\s-]?level|high[\s-]?end|all[\s-]?around|all[\s-]?rounder|for\s+[\w\s/-]{1,30}|[\w\s/-]{1,28}\s+(?:pick|choice|option|alternative|monitor|frame|calendar|screen|display))|runner[\s-]up|honorable\s+mention|editor'?s?\s+choice|our\s+(?:top\s+)?pick|my\s+(?:top\s+)?pick|综合最优选|综合首选|首选推荐|最佳性价比|性价比首选|预算首选|入门首选|旗舰首选|便携首选|大屏首选)$/iu;

function extractItemHeader(rest: string): string {
  const bounded = rest.slice(0, 160).replace(/^[ \t]*(?:\*\*|__|\*|`)+/, '');
  let depth = 0;
  let cutAt = Math.min(bounded.length, 120);
  let delimiterLen = 0;

  for (let i = 0; i < cutAt; i += 1) {
    const ch = bounded[i] ?? '';
    if (ch === '(' || ch === '（' || ch === '[' || ch === '【') {
      depth += 1;
      continue;
    }
    if (ch === ')' || ch === '）' || ch === ']' || ch === '】') {
      if (depth > 0) depth -= 1;
      continue;
    }
    if (depth === 0) {
      if (ch === '：' || ch === ':' || ch === '—' || ch === '–' || ch === '。') {
        cutAt = i;
        delimiterLen = 1;
        break;
      }
      if (ch === '-' && i > 0 && bounded[i - 1] === ' ' && bounded[i + 1] === ' ') {
        cutAt = i - 1;
        delimiterLen = 3;
        break;
      }
    }
  }

  const primary = bounded
    .slice(0, cutAt)
    .replace(/\*\*|__/g, '')
    .replace(/^[ \t*`]+|[ \t*`]+$/g, '')
    .trim();

  // When a heading uses "Best Budget Pick: BrandX Model" or "综合最优选：品牌A",
  // strip the leading award/category label and extract the actual entity after the delimiter (#505).
  if (delimiterLen > 0 && primary && LEADING_AWARD_HEADER_PREFIX_RE.test(primary)) {
    const after = bounded
      .slice(cutAt + delimiterLen)
      .replace(/^[ \t*`—–:-]+/, '')
      .trim();
    if (after.length >= 2) {
      let innerCut = Math.min(after.length, 100);
      let innerDepth = 0;
      for (let i = 0; i < innerCut; i += 1) {
        const ch = after[i] ?? '';
        if (ch === '(' || ch === '（' || ch === '[' || ch === '【') {
          innerDepth += 1;
          continue;
        }
        if (ch === ')' || ch === '）' || ch === ']' || ch === '】') {
          if (innerDepth > 0) innerDepth -= 1;
          continue;
        }
        if (innerDepth === 0) {
          if (ch === '：' || ch === ':' || ch === '—' || ch === '–' || ch === '。') {
            innerCut = i;
            break;
          }
          if (ch === '-' && i > 0 && after[i - 1] === ' ' && after[i + 1] === ' ') {
            innerCut = i - 1;
            break;
          }
        }
      }
      const entity = after
        .slice(0, innerCut)
        .replace(/\*\*|__/g, '')
        .replace(/^[ \t*`]+|[ \t*`]+$/g, '')
        .trim();
      if (entity.length >= 2) {
        return entity;
      }
    }
  }

  return primary;
}

/**
 * 线性时间 $O(N)$ 解析回答中的有序列表 / Markdown 标题 / 项目符号推荐清单。
 * 小数如 "2.5G"、"14.5W" 不会误判为编号列表项。
 */
export function extractStructuredRecommendationItems(text: string): StructuredListItem[] {
  if (typeof text !== 'string' || !text.trim()) return [];

  type ParsedLineItem = {
    kind: StructuredListItemKind;
    headingLevel: number;
    explicitRank: number | null;
    startOffset: number;
    lineEndOffset: number;
    headerText: string;
    headerStartOffset: number;
    headerEndOffset: number;
  };

  type ActiveOrderedState = {
    blockId: number;
    headingLevel: number;
    lastExplicitRank: number | null;
    ordinal: number;
    lastItem: StructuredListItem;
    sawBreakingProse: boolean;
  };
  type ActiveHeadingState = {
    blockId: number;
    headingLevel: number;
    ordinal: number;
    lastItem: StructuredListItem;
  };
  type ActiveBulletState = {
    blockId: number;
    ordinal: number;
    lastItem: StructuredListItem;
    sawBreakingProse: boolean;
  };

  const items: StructuredListItem[] = [];
  let nextBlockId = 0;
  let activeOrdered: ActiveOrderedState | null = null;
  const headingBlocksByLevel = new Map<number, ActiveHeadingState>();
  let activeBullet: ActiveBulletState | null = null;
  let sawBlankLine = false;

  const closeItem = (item: StructuredListItem | null | undefined, endOffset: number) => {
    if (item && item.endOffset === text.length) {
      item.endOffset = endOffset;
      item.bodyText = text.slice(item.startOffset, item.endOffset).trim();
    }
  };

  const closeHeadingsAtOrDeeperThan = (minLevel: number, endOffset: number) => {
    for (const [level, state] of [...headingBlocksByLevel.entries()]) {
      if (level >= minLevel) {
        closeItem(state.lastItem, endOffset);
        headingBlocksByLevel.delete(level);
      }
    }
  };

  const parseLine = (line: string, lineStart: number): ParsedLineItem | null => {
    const sample = line.slice(0, 240);
    let match: RegExpMatchArray | null;

    if ((match = sample.match(HEADING_NUMBERED_LINE))) {
      const rank = parseRankToken(match[2] ?? '');
      const rest = match[3] ?? '';
      if (rank !== null && rest.trim()) {
        const restStart = lineStart + sample.length - rest.length;
        const headerText = extractItemHeader(rest);
        return {
          kind: 'ordered',
          headingLevel: (match[1] ?? '').length,
          explicitRank: rank,
          startOffset: lineStart,
          lineEndOffset: lineStart + line.length,
          headerText,
          headerStartOffset: restStart,
          headerEndOffset: Math.min(lineStart + line.length, restStart + headerText.length),
        };
      }
    }

    if ((match = sample.match(BOLD_NUMBERED_LINE))) {
      const rank = parseRankToken(match[1] ?? '');
      const rest = match[2] ?? '';
      if (rank !== null && rest.trim()) {
        const restStart = lineStart + sample.length - rest.length;
        const headerText = extractItemHeader(rest);
        return {
          kind: 'ordered',
          headingLevel: 0,
          explicitRank: rank,
          startOffset: lineStart,
          lineEndOffset: lineStart + line.length,
          headerText,
          headerStartOffset: restStart,
          headerEndOffset: Math.min(lineStart + line.length, restStart + headerText.length),
        };
      }
    }

    if ((match = sample.match(PLAIN_NUMBERED_LINE))) {
      const rank = parseRankToken(match[1] ?? '');
      const rest = match[2] ?? '';
      if (rank !== null && rest.trim()) {
        const restStart = lineStart + sample.length - rest.length;
        const headerText = extractItemHeader(rest);
        return {
          kind: 'ordered',
          headingLevel: 0,
          explicitRank: rank,
          startOffset: lineStart,
          lineEndOffset: lineStart + line.length,
          headerText,
          headerStartOffset: restStart,
          headerEndOffset: Math.min(lineStart + line.length, restStart + headerText.length),
        };
      }
    }

    if ((match = sample.match(PAREN_NUMBERED_LINE))) {
      const rank = parseRankToken(match[1] ?? '');
      const rest = match[2] ?? '';
      if (rank !== null && rest.trim()) {
        const restStart = lineStart + sample.length - rest.length;
        const headerText = extractItemHeader(rest);
        return {
          kind: 'ordered',
          headingLevel: 0,
          explicitRank: rank,
          startOffset: lineStart,
          lineEndOffset: lineStart + line.length,
          headerText,
          headerStartOffset: restStart,
          headerEndOffset: Math.min(lineStart + line.length, restStart + headerText.length),
        };
      }
    }

    if ((match = sample.match(CN_NUMERAL_LINE))) {
      const rank = parseRankToken(match[1] ?? '');
      const rest = match[2] ?? '';
      if (rank !== null && rest.trim()) {
        const restStart = lineStart + sample.length - rest.length;
        const headerText = extractItemHeader(rest);
        return {
          kind: 'ordered',
          headingLevel: 0,
          explicitRank: rank,
          startOffset: lineStart,
          lineEndOffset: lineStart + line.length,
          headerText,
          headerStartOffset: restStart,
          headerEndOffset: Math.min(lineStart + line.length, restStart + headerText.length),
        };
      }
    }

    if ((match = sample.match(ORDINAL_RANK_LINE))) {
      const rawRank = match[1] ?? match[2] ?? match[3] ?? '';
      const rank = parseRankToken(rawRank);
      const rest = match[4] ?? '';
      if (rank !== null && rest.trim()) {
        const restStart = lineStart + sample.length - rest.length;
        const headerText = extractItemHeader(rest);
        return {
          kind: 'ordered',
          headingLevel: 0,
          explicitRank: rank,
          startOffset: lineStart,
          lineEndOffset: lineStart + line.length,
          headerText,
          headerStartOffset: restStart,
          headerEndOffset: Math.min(lineStart + line.length, restStart + headerText.length),
        };
      }
    }

    if ((match = sample.match(MARKDOWN_HEADING_LINE))) {
      const rest = match[2] ?? '';
      if (rest.trim()) {
        const restStart = lineStart + sample.length - rest.length;
        const headerText = extractItemHeader(rest);
        return {
          kind: 'heading',
          headingLevel: (match[1] ?? '').length,
          explicitRank: null,
          startOffset: lineStart,
          lineEndOffset: lineStart + line.length,
          headerText,
          headerStartOffset: restStart,
          headerEndOffset: Math.min(lineStart + line.length, restStart + headerText.length),
        };
      }
    }

    if ((match = sample.match(BULLET_LINE))) {
      const rest = match[1] ?? '';
      if (rest.trim()) {
        const restStart = lineStart + sample.length - rest.length;
        const headerText = extractItemHeader(rest);
        return {
          kind: 'bullet',
          headingLevel: 0,
          explicitRank: null,
          startOffset: lineStart,
          lineEndOffset: lineStart + line.length,
          headerText,
          headerStartOffset: restStart,
          headerEndOffset: Math.min(lineStart + line.length, restStart + headerText.length),
        };
      }
    }

    return null;
  };

  let pos = 0;
  const len = text.length;
  while (pos <= len) {
    const nlIdx = text.indexOf('\n', pos);
    const rawLineEnd = nlIdx === -1 ? len : nlIdx;
    const lineEnd = rawLineEnd > pos && text[rawLineEnd - 1] === '\r' ? rawLineEnd - 1 : rawLineEnd;
    const line = text.slice(pos, lineEnd);
    const trimmed = line.trim();

    if (!trimmed) {
      sawBlankLine = true;
    } else {
      const parsed = parseLine(line, pos);
      if (parsed) {
        if (parsed.kind === 'ordered') {
          if (activeBullet) {
            closeItem(activeBullet.lastItem, parsed.startOffset);
            activeBullet = null;
          }
          if (parsed.headingLevel > 0) {
            closeHeadingsAtOrDeeperThan(parsed.headingLevel, parsed.startOffset);
          }

          let blockId: number;
          let ordinal: number;
          const canContinueOrdered =
            activeOrdered !== null &&
            activeOrdered.headingLevel === parsed.headingLevel &&
            !(
              parsed.explicitRank !== null &&
              activeOrdered.lastExplicitRank !== null &&
              parsed.explicitRank <= activeOrdered.lastExplicitRank
            ) &&
            (!activeOrdered.sawBreakingProse ||
              parsed.headingLevel > 0 ||
              (parsed.explicitRank !== null &&
                activeOrdered.lastExplicitRank !== null &&
                parsed.explicitRank > activeOrdered.lastExplicitRank &&
                parsed.explicitRank <= activeOrdered.lastExplicitRank + 3));

          if (activeOrdered) {
            closeItem(activeOrdered.lastItem, parsed.startOffset);
          }
          if (canContinueOrdered && activeOrdered) {
            blockId = activeOrdered.blockId;
            ordinal = activeOrdered.ordinal + 1;
          } else {
            blockId = nextBlockId;
            nextBlockId += 1;
            ordinal = 1;
          }

          const newItem: StructuredListItem = {
            kind: 'ordered',
            blockId,
            explicitRank: parsed.explicitRank,
            ordinal,
            startOffset: parsed.startOffset,
            endOffset: text.length,
            headerText: parsed.headerText,
            headerStartOffset: parsed.headerStartOffset,
            headerEndOffset: parsed.headerEndOffset,
            bodyText: '',
          };
          items.push(newItem);
          activeOrdered = {
            blockId,
            headingLevel: parsed.headingLevel,
            lastExplicitRank: parsed.explicitRank,
            ordinal,
            lastItem: newItem,
            sawBreakingProse: false,
          };
        } else if (parsed.kind === 'heading') {
          if (activeBullet) {
            closeItem(activeBullet.lastItem, parsed.startOffset);
            activeBullet = null;
          }
          if (
            activeOrdered &&
            (activeOrdered.headingLevel === 0 || parsed.headingLevel <= activeOrdered.headingLevel)
          ) {
            closeItem(activeOrdered.lastItem, parsed.startOffset);
            activeOrdered = null;
          }

          closeHeadingsAtOrDeeperThan(parsed.headingLevel + 1, parsed.startOffset);
          const existingSameLevel = headingBlocksByLevel.get(parsed.headingLevel) ?? null;
          let blockId: number;
          let ordinal: number;
          if (existingSameLevel) {
            closeItem(existingSameLevel.lastItem, parsed.startOffset);
            blockId = existingSameLevel.blockId;
            ordinal = existingSameLevel.ordinal + 1;
          } else {
            blockId = nextBlockId;
            nextBlockId += 1;
            ordinal = 1;
          }

          const newItem: StructuredListItem = {
            kind: 'heading',
            blockId,
            explicitRank: null,
            ordinal,
            startOffset: parsed.startOffset,
            endOffset: text.length,
            headerText: parsed.headerText,
            headerStartOffset: parsed.headerStartOffset,
            headerEndOffset: parsed.headerEndOffset,
            bodyText: '',
          };
          items.push(newItem);
          headingBlocksByLevel.set(parsed.headingLevel, {
            blockId,
            headingLevel: parsed.headingLevel,
            ordinal,
            lastItem: newItem,
          });
        } else {
          // Bullet item: keep enclosing heading / ordered blocks intact so sub-bullets
          // under ### headings or numbered items do not fragment the parent recommendation list.
          if (activeBullet) {
            closeItem(activeBullet.lastItem, parsed.startOffset);
          }
          let blockId: number;
          let ordinal: number;
          if (activeBullet && !activeBullet.sawBreakingProse) {
            blockId = activeBullet.blockId;
            ordinal = activeBullet.ordinal + 1;
          } else {
            blockId = nextBlockId;
            nextBlockId += 1;
            ordinal = 1;
          }

          const newItem: StructuredListItem = {
            kind: 'bullet',
            blockId,
            explicitRank: null,
            ordinal,
            startOffset: parsed.startOffset,
            endOffset: text.length,
            headerText: parsed.headerText,
            headerStartOffset: parsed.headerStartOffset,
            headerEndOffset: parsed.headerEndOffset,
            bodyText: '',
          };
          items.push(newItem);
          activeBullet = {
            blockId,
            ordinal,
            lastItem: newItem,
            sawBreakingProse: false,
          };
        }
        sawBlankLine = false;
      } else {
        // Unindented prose after a blank line closes the current bullet/plain-ordered item span.
        if (sawBlankLine) {
          if (activeBullet) {
            closeItem(activeBullet.lastItem, pos);
            activeBullet.sawBreakingProse = true;
          }
          if (activeOrdered && activeOrdered.headingLevel === 0) {
            closeItem(activeOrdered.lastItem, pos);
            activeOrdered.sawBreakingProse = true;
          }
        }
        sawBlankLine = false;
      }
    }

    if (nlIdx === -1) break;
    pos = nlIdx + 1;
  }

  for (const item of items) {
    if (!item.bodyText) {
      item.bodyText = text.slice(item.startOffset, item.endOffset).trim();
    }
  }

  return items;
}
