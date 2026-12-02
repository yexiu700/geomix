import { extractMissingFactSlots, type MissingFactSlot } from '@geomix/shared';

export type MissingFactSlotGroup = {
  key: string;
  hint: string;
  /** Disambiguates same-hint placeholders across comparison table columns/rows (e.g. product model name). */
  scopeLabel?: string;
  slots: MissingFactSlot[];
  contexts: string[];
};

type MarkdownLine = {
  lineIndex: number;
  start: number;
  end: number;
  text: string;
};

type PipeCell = {
  colIndex: number;
  start: number;
  end: number;
  rawText: string;
};

type ParsedTableRow = {
  tableIndex: number;
  rowIndex: number;
  lineIndex: number;
  headers: string[];
  colCount: number;
  cells: PipeCell[];
};

type TableCellHit = {
  tableIndex: number;
  rowIndex: number;
  colIndex: number;
  colCount: number;
  headerLabel: string;
  rowLabel: string;
  cellText: string;
};

const PLACEHOLDER_TOKEN_RE = /\[(?:待补充|TBD)(?:[：:][^[\]]*)?\]/gi;
const GENERIC_VALUE_HEADER_RE =
  /^(?:值|数值|实测值|参数值|参考值|指标值|结果|内容|value|spec|specs|details?)$/i;

function splitLinesWithOffsets(markdown: string): MarkdownLine[] {
  const lines: MarkdownLine[] = [];
  let offset = 0;
  let lineIndex = 0;
  while (offset <= markdown.length) {
    const nextNl = markdown.indexOf('\n', offset);
    const rawEnd = nextNl === -1 ? markdown.length : nextNl;
    const end = rawEnd > offset && markdown[rawEnd - 1] === '\r' ? rawEnd - 1 : rawEnd;
    lines.push({
      lineIndex,
      start: offset,
      end,
      text: markdown.slice(offset, end),
    });
    if (nextNl === -1) break;
    offset = nextNl + 1;
    lineIndex += 1;
  }
  return lines;
}

function parsePipeCells(lineText: string, lineStart: number): PipeCell[] | null {
  const trimmed = lineText.trim();
  if (!trimmed.includes('|')) return null;

  const pipeIndices: number[] = [];
  for (let i = 0; i < lineText.length; i += 1) {
    if (lineText[i] === '|' && (i === 0 || lineText[i - 1] !== '\\')) {
      pipeIndices.push(i);
    }
  }
  if (pipeIndices.length === 0) return null;

  const rawSegments: Array<{ start: number; end: number; text: string }> = [];
  let cursor = 0;
  for (const idx of pipeIndices) {
    rawSegments.push({ start: cursor, end: idx, text: lineText.slice(cursor, idx) });
    cursor = idx + 1;
  }
  rawSegments.push({ start: cursor, end: lineText.length, text: lineText.slice(cursor) });

  if (rawSegments.length > 0 && rawSegments[0]!.text.trim() === '') {
    rawSegments.shift();
  }
  if (rawSegments.length > 0 && rawSegments[rawSegments.length - 1]!.text.trim() === '') {
    rawSegments.pop();
  }
  if (rawSegments.length < 2) return null;

  return rawSegments.map((seg, colIndex) => ({
    colIndex,
    start: lineStart + seg.start,
    end: lineStart + seg.end,
    rawText: seg.text.trim(),
  }));
}

function isMarkdownSeparatorRow(cells: readonly PipeCell[] | null): boolean {
  if (!cells || cells.length < 2) return false;
  return cells.every((cell) => /^:?-{2,}:?$/.test(cell.rawText));
}

function cleanTableLabel(raw: string): string {
  const cleaned = raw
    .replace(PLACEHOLDER_TOKEN_RE, '')
    .replace(/\*\*|__|~~|`/g, '')
    .replace(/\\\|/g, '|')
    .replace(/\s+/g, ' ')
    .trim();
  return cleaned;
}

function parseMarkdownTables(lines: readonly MarkdownLine[]): Map<number, ParsedTableRow> {
  const rowByLineIndex = new Map<number, ParsedTableRow>();
  let tableIndex = 0;
  let inFence = false;
  let i = 0;

  while (i < lines.length) {
    const line = lines[i]!;
    if (/^\s*```/.test(line.text)) {
      inFence = !inFence;
      i += 1;
      continue;
    }
    if (inFence) {
      i += 1;
      continue;
    }

    const headerCells = parsePipeCells(line.text, line.start);
    const sepLine = i + 1 < lines.length ? lines[i + 1]! : null;
    const sepCells = sepLine ? parsePipeCells(sepLine.text, sepLine.start) : null;

    if (headerCells && isMarkdownSeparatorRow(sepCells)) {
      const headers = headerCells.map((cell) => cleanTableLabel(cell.rawText));
      let r = i + 2;
      let rowIndex = 0;
      while (r < lines.length) {
        const dataLine = lines[r]!;
        if (/^\s*```/.test(dataLine.text)) break;
        const dataCells = parsePipeCells(dataLine.text, dataLine.start);
        if (!dataCells || isMarkdownSeparatorRow(dataCells)) break;
        rowByLineIndex.set(dataLine.lineIndex, {
          tableIndex,
          rowIndex,
          lineIndex: dataLine.lineIndex,
          headers,
          colCount: Math.max(headers.length, dataCells.length),
          cells: dataCells,
        });
        rowIndex += 1;
        r += 1;
      }
      tableIndex += 1;
      i = r;
      continue;
    }

    i += 1;
  }

  return rowByLineIndex;
}

function findLineForOffset(lines: readonly MarkdownLine[], offset: number): MarkdownLine | null {
  let lo = 0;
  let hi = lines.length - 1;
  while (lo <= hi) {
    const mid = (lo + hi) >> 1;
    const line = lines[mid]!;
    if (offset < line.start) {
      hi = mid - 1;
    } else if (offset > line.end) {
      lo = mid + 1;
    } else {
      return line;
    }
  }
  return null;
}

function findTableCellHit(
  tableRows: ReadonlyMap<number, ParsedTableRow>,
  line: MarkdownLine | null,
  slot: MissingFactSlot,
): TableCellHit | null {
  if (!line) return null;
  const row = tableRows.get(line.lineIndex);
  if (!row) return null;
  const cell = row.cells.find((c) => slot.start >= c.start && slot.start <= c.end);
  if (!cell) return null;
  return {
    tableIndex: row.tableIndex,
    rowIndex: row.rowIndex,
    colIndex: cell.colIndex,
    colCount: row.colCount,
    headerLabel: row.headers[cell.colIndex] ?? '',
    rowLabel: cleanTableLabel(row.cells[0]?.rawText ?? ''),
    cellText: cell.rawText.replace(/\\\|/g, '|').replace(/\s+/g, ' ').trim(),
  };
}

function formatSnippetFromHit(
  markdown: string,
  slot: MissingFactSlot,
  line: MarkdownLine | null,
  hit: TableCellHit | null,
  radius: number,
): string {
  if (hit) {
    const header = hit.headerLabel;
    const row = hit.colIndex > 0 ? hit.rowLabel : '';
    const cellText = hit.cellText || slot.raw;
    if (header && row && header !== row) {
      return `表格「${header}」· ${row}：${cellText}`;
    }
    if (header) {
      return `表格「${header}」：${cellText}`;
    }
    if (row) {
      return `表格 · ${row}：${cellText}`;
    }
    return `表格：${cellText}`;
  }

  if (line) {
    const pipeCells = parsePipeCells(line.text, line.start);
    if (pipeCells) {
      const hitCell = pipeCells.find((c) => slot.start >= c.start && slot.start <= c.end);
      const firstLabel =
        hitCell && hitCell.colIndex > 0 ? cleanTableLabel(pipeCells[0]?.rawText ?? '') : '';
      if (hitCell && firstLabel) {
        return `${firstLabel}：${hitCell.rawText}`;
      }
      const joined = pipeCells
        .map((c) => c.rawText)
        .filter(Boolean)
        .join(' · ');
      if (joined) return joined;
    }
  }

  const safeStart = Math.max(0, Math.min(slot.start, markdown.length));
  const safeEnd = Math.max(safeStart, Math.min(slot.end, markdown.length));
  const lineStart = safeStart > 0 ? markdown.lastIndexOf('\n', safeStart - 1) + 1 : 0;
  const nextNewline = markdown.indexOf('\n', safeEnd);
  const lineEnd = nextNewline === -1 ? markdown.length : nextNewline;

  const sliceStart = Math.max(lineStart, safeStart - radius);
  const sliceEnd = Math.min(lineEnd, safeEnd + radius);
  const prefix = sliceStart > lineStart ? '…' : '';
  const suffix = sliceEnd < lineEnd ? '…' : '';
  return `${prefix}${markdown.slice(sliceStart, sliceEnd).trim()}${suffix}`;
}

export function extractSlotContextSnippet(
  markdown: string,
  slot: MissingFactSlot,
  radius = 48,
): string {
  if (!markdown) return slot.raw;
  const lines = splitLinesWithOffsets(markdown);
  const tableRows = parseMarkdownTables(lines);
  const line = findLineForOffset(lines, Math.max(0, Math.min(slot.start, markdown.length)));
  const hit = findTableCellHit(tableRows, line, slot);
  return formatSnippetFromHit(markdown, slot, line, hit, radius);
}

function resolveTableScopeLabel(
  hit: TableCellHit,
  normHint: string,
  variesByCol: boolean,
  variesByRow: boolean,
): string {
  const header = hit.headerLabel.trim();
  const row = hit.rowLabel.trim();
  const headerIsGeneric =
    !header ||
    GENERIC_VALUE_HEADER_RE.test(header) ||
    header.toLowerCase() === normHint ||
    normHint.includes(header.toLowerCase());
  const rowIsSameAsHint =
    !row || row.toLowerCase() === normHint || normHint.includes(row.toLowerCase());

  if (variesByCol && !variesByRow) {
    return header || `第 ${hit.colIndex + 1} 列`;
  }
  if (variesByRow && !variesByCol) {
    return row || `第 ${hit.rowIndex + 1} 行`;
  }
  if (variesByCol && variesByRow) {
    if (header && row && !headerIsGeneric && !rowIsSameAsHint && header !== row) {
      return `${header} · ${row}`;
    }
    return header || row || `第 ${hit.rowIndex + 1} 行第 ${hit.colIndex + 1} 列`;
  }

  if (hit.colCount >= 3 && hit.colIndex >= 1) {
    if (header && !headerIsGeneric) return header;
    if (row && !rowIsSameAsHint) return row;
    return header || row || `第 ${hit.colIndex + 1} 列`;
  }
  return row || header || `第 ${hit.rowIndex + 1} 行`;
}

export function groupMissingFactSlots(
  markdown: string,
  slots?: readonly MissingFactSlot[],
): MissingFactSlotGroup[] {
  const sourceSlots = slots ?? extractMissingFactSlots(markdown);
  const lines = markdown ? splitLinesWithOffsets(markdown) : [];
  const tableRows = markdown ? parseMarkdownTables(lines) : new Map<number, ParsedTableRow>();

  // Pre-scan slot locations so multi-product comparison tables (columns or rows) stay distinct
  type SlotLocation = {
    slot: MissingFactSlot;
    cleanHint: string;
    normHint: string;
    line: MarkdownLine | null;
    tableHit: TableCellHit | null;
    inlinePipeCol: number | null;
  };

  const locations: SlotLocation[] = [];
  const tableHintCols = new Map<string, Set<number>>();
  const tableHintRows = new Map<string, Set<number>>();
  const tableHintCells = new Map<string, Set<string>>();
  const inlinePipeLineHintCounts = new Map<string, number>();

  for (const slot of sourceSlots) {
    const cleanHint = slot.hint.trim();
    const normHint = cleanHint.replace(/\s+/g, ' ').toLowerCase();
    const line =
      lines.length > 0
        ? findLineForOffset(lines, Math.max(0, Math.min(slot.start, markdown.length)))
        : null;
    const tableHit = findTableCellHit(tableRows, line, slot);
    let inlinePipeCol: number | null = null;

    if (normHint) {
      if (tableHit) {
        const thKey = `${tableHit.tableIndex}::${normHint}`;
        if (!tableHintCols.has(thKey)) tableHintCols.set(thKey, new Set());
        if (!tableHintRows.has(thKey)) tableHintRows.set(thKey, new Set());
        if (!tableHintCells.has(thKey)) tableHintCells.set(thKey, new Set());
        tableHintCols.get(thKey)!.add(tableHit.colIndex);
        tableHintRows.get(thKey)!.add(tableHit.rowIndex);
        tableHintCells.get(thKey)!.add(`${tableHit.rowIndex}:${tableHit.colIndex}`);
      } else if (line) {
        const pipeCells = parsePipeCells(line.text, line.start);
        if (pipeCells) {
          const hitCell = pipeCells.find((c) => slot.start >= c.start && slot.start <= c.end);
          if (hitCell) {
            inlinePipeCol = hitCell.colIndex;
            const lhKey = `${line.lineIndex}::${normHint}`;
            inlinePipeLineHintCounts.set(lhKey, (inlinePipeLineHintCounts.get(lhKey) ?? 0) + 1);
          }
        }
      }
    }

    locations.push({ slot, cleanHint, normHint, line, tableHit, inlinePipeCol });
  }

  const groups: MissingFactSlotGroup[] = [];
  const byKey = new Map<string, MissingFactSlotGroup>();

  for (const loc of locations) {
    const { slot, cleanHint, normHint, line, tableHit, inlinePipeCol } = loc;
    const displayHint = cleanHint.length > 0 ? cleanHint : '待补充参数';
    const context = formatSnippetFromHit(markdown, slot, line, tableHit, 48);

    let key: string;
    let scopeLabel: string | undefined;

    if (!normHint) {
      key = `empty:${slot.index}`;
    } else if (tableHit) {
      const thKey = `${tableHit.tableIndex}::${normHint}`;
      const colCountForHint = tableHintCols.get(thKey)?.size ?? 0;
      const rowCountForHint = tableHintRows.get(thKey)?.size ?? 0;
      const cellCountForHint = tableHintCells.get(thKey)?.size ?? 0;
      const isComparisonTableCell =
        (tableHit.colCount >= 3 && tableHit.colIndex >= 1) || cellCountForHint > 1;

      if (isComparisonTableCell) {
        key = `hint:${normHint}::t${tableHit.tableIndex}:r${tableHit.rowIndex}:c${tableHit.colIndex}`;
        scopeLabel = resolveTableScopeLabel(
          tableHit,
          normHint,
          colCountForHint > 1,
          rowCountForHint > 1,
        );
      } else {
        key = `hint:${normHint}`;
      }
    } else if (
      line &&
      inlinePipeCol !== null &&
      (inlinePipeLineHintCounts.get(`${line.lineIndex}::${normHint}`) ?? 0) > 1
    ) {
      key = `hint:${normHint}::l${line.lineIndex}:c${inlinePipeCol}`;
      scopeLabel = `第 ${inlinePipeCol + 1} 列`;
    } else {
      key = `hint:${normHint}`;
    }

    const existing = byKey.get(key);
    if (existing) {
      existing.slots.push(slot);
      existing.contexts.push(context);
    } else {
      const nextGroup: MissingFactSlotGroup = {
        key,
        hint: displayHint,
        ...(scopeLabel ? { scopeLabel } : {}),
        slots: [slot],
        contexts: [context],
      };
      byKey.set(key, nextGroup);
      groups.push(nextGroup);
    }
  }

  return groups;
}

export function batchReplaceMissingFactSlots(
  markdown: string,
  replacements: ReadonlyArray<{ slot: MissingFactSlot; value: string }>,
): string {
  const validByStart = new Map<number, { slot: MissingFactSlot; value: string }>();

  for (const entry of replacements) {
    const cleanValue = entry.value.trim();
    if (!cleanValue) continue;
    const { slot } = entry;
    if (!Number.isInteger(slot.start) || !Number.isInteger(slot.end)) continue;
    if (slot.start < 0 || slot.end > markdown.length || slot.end <= slot.start) continue;
    if (markdown.slice(slot.start, slot.end) !== slot.raw) continue;
    if (!validByStart.has(slot.start)) {
      validByStart.set(slot.start, { slot, value: cleanValue });
    }
  }

  const ordered = Array.from(validByStart.values()).sort((a, b) => b.slot.start - a.slot.start);
  let output = markdown;
  let prevStart = Number.POSITIVE_INFINITY;

  for (const item of ordered) {
    if (item.slot.end > prevStart) {
      // Skip overlapping intervals defensively
      continue;
    }
    output = output.slice(0, item.slot.start) + item.value + output.slice(item.slot.end);
    prevStart = item.slot.start;
  }

  return output;
}
