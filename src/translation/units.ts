import type {
  BlockNode,
  BilingualDocument,
  ImageBlock,
  InlineNode,
  LangCode,
  LeafBlock,
} from '../document/model';
import { inlineToPlainText, isLeafBlock } from '../document/model';
import { walkBlocks } from '../document/ids';
import { inlineToMarkdown } from '../document/inline/toMarkdown';
import { fromMarkdownInline, phrasingToInline } from '../document/inline/fromMarkdown';
import { markdownProcessor } from '../document/inline/toMarkdown';
import type { Root, Table, TableRow } from 'mdast';
import { createHash } from 'node:crypto';
import type { PreparedRequest, TranslationRequest, TranslationUnit } from './translator';

export interface UnitSnapshot {
  unit: TranslationUnit;
  sourceLang: LangCode;
  targetLang: LangCode;
  source: string;
  sourceRevisions: number[];
  targetRevisions: number[];
  sourceHash: string;
}

export function sha256(value: string): string {
  return createHash('sha256').update(value, 'utf8').digest('hex').slice(0, 16);
}

export function tableCells(table: BlockNode): LeafBlock[] {
  if (table.type !== 'table') {
    return [];
  }
  const cells: LeafBlock[] = [];
  for (const row of table.children) {
    cells.push(...tableRowCells(row));
  }
  return cells;
}

function tableRowCells(row: BlockNode | undefined): LeafBlock[] {
  if (!row || row.type !== 'tableRow') {
    return [];
  }
  return row.children.filter((cell): cell is LeafBlock => cell.type === 'tableCell');
}

function tableWidth(table: BlockNode): number {
  if (table.type !== 'table') {
    return 1;
  }
  return Math.max(1, ...table.children.map((row) => tableRowCells(row).length));
}

function findTableForRow(model: BilingualDocument, rowId: string): BlockNode | undefined {
  let found: BlockNode | undefined;
  walkBlocks(model.blocks, (node) => {
    if (node.type !== 'table') {
      return;
    }
    if (node.children.some((row) => row.id === rowId)) {
      found = node;
    }
  });
  return found;
}

function markdownTableRow(cells: LeafBlock[], lang: LangCode, width: number): string {
  const values = cells.map((cell) =>
    escapeTableCell(inlineToMarkdown(cell.langs[lang]?.content ?? [])),
  );
  while (values.length < width) {
    values.push('');
  }
  return `| ${values.join(' | ')} |`;
}

/** Serializes the header row of the table containing `rowId`, padded to its full width. */
export function tableHeaderMarkdown(
  model: BilingualDocument,
  rowId: string,
  lang: LangCode,
): string {
  const table = findTableForRow(model, rowId);
  if (!table || table.type !== 'table') {
    return '';
  }
  const header = table.children.find((row) => row.type === 'tableRow');
  if (!header) {
    return '';
  }
  return markdownTableRow(tableRowCells(header), lang, tableWidth(table));
}

export function collectUnits(model: BilingualDocument): TranslationUnit[] {
  const units: TranslationUnit[] = [];
  let order = 0;

  const visit = (nodes: BlockNode[]) => {
    for (const node of nodes) {
      if (node.type === 'table') {
        const headerBlockIds = tableRowCells(
          node.children.find((row) => row.type === 'tableRow'),
        ).map((cell) => cell.id);
        let rowIndex = 0;
        for (const row of node.children) {
          if (row.type !== 'tableRow') {
            continue;
          }
          const cellIds = tableRowCells(row).map((cell) => cell.id);
          if (cellIds.length > 0) {
            units.push({
              id: row.id,
              kind: 'table-row',
              blockIds: cellIds,
              blockType: 'tableRow',
              order: order++,
              table: { rowIndex, isHeader: rowIndex === 0, headerBlockIds: [...headerBlockIds] },
            });
          }
          rowIndex += 1;
        }
        continue;
      }
      if (node.type === 'codeBlock') {
        units.push({
          id: node.id,
          kind: 'code-block',
          blockIds: [node.id],
          blockType: 'codeBlock',
          attrs: node.attrs,
          order: order++,
        });
        continue;
      }
      if (node.type === 'image') {
        if (Object.keys(node.alt).length > 0) {
          units.push({
            id: node.id,
            kind: 'image-alt',
            blockIds: [node.id],
            blockType: 'image',
            attrs: node.attrs,
            order: order++,
          });
        }
        continue;
      }
      if (isLeafBlock(node)) {
        units.push({
          id: node.id,
          kind: 'leaf',
          blockIds: [node.id],
          blockType: node.type,
          attrs: node.attrs,
          order: order++,
        });
        continue;
      }
      if ('children' in node) {
        visit(node.children);
      }
    }
  };

  visit(model.blocks);
  return units;
}

function findNode(model: BilingualDocument, id: string): BlockNode | undefined {
  let found: BlockNode | undefined;
  walkBlocks(model.blocks, (node) => {
    if (node.id === id) {
      found = node;
    }
  });
  return found;
}

export function findUnit(model: BilingualDocument, unitId: string): TranslationUnit | undefined {
  return collectUnits(model).find((unit) => unit.id === unitId);
}

function escapeTableCell(value: string): string {
  return value.replace(/\|/g, '\\|').replace(/\r?\n/g, ' ');
}

export function tableToMarkdown(model: BilingualDocument, table: BlockNode, lang: LangCode): string {
  if (table.type !== 'table') {
    return '';
  }
  const rows: string[][] = [];
  for (const row of table.children) {
    if (row.type !== 'tableRow') {
      continue;
    }
    const cells: string[] = [];
    for (const cell of row.children) {
      if (cell.type === 'tableCell') {
        const content = cell.langs[lang]?.content ?? [];
        cells.push(escapeTableCell(inlineToMarkdown(content)));
      }
    }
    rows.push(cells);
  }
  if (rows.length === 0) {
    return '';
  }
  const width = Math.max(...rows.map((row) => row.length), 1);
  const padded = rows.map((row) => [...row, ...Array(Math.max(0, width - row.length)).fill('')]);
  const header = padded[0] ?? [];
  const lines = [
    `| ${header.join(' | ')} |`,
    `| ${Array(width).fill('---').join(' | ')} |`,
  ];
  for (let index = 1; index < padded.length; index += 1) {
    const row = padded[index] ?? [];
    lines.push(`| ${row.join(' | ')} |`);
  }
  return lines.join('\n');
}

export function parseTableMarkdown(markdown: string): { rows: InlineNode[][][]; columns: number } | null {
  const tree = markdownProcessor.parse(markdown) as Root;
  const significant = tree.children.filter(
    (child) => !(child.type === 'paragraph' && child.children.length === 0),
  );
  const tables = significant.filter((child): child is Table => child.type === 'table');
  if (tables.length !== 1 || significant.length !== 1) {
    return null;
  }
  const table = tables[0];
  if (!table) {
    return null;
  }
  const rows: InlineNode[][][] = [];
  let columns = -1;
  for (const row of table.children as TableRow[]) {
    if (row.type !== 'tableRow') {
      return null;
    }
    if (columns === -1) {
      columns = row.children.length;
    } else if (row.children.length !== columns) {
      return null;
    }
    const cells = row.children.map((cell) => phrasingToInline(cell.children));
    rows.push(cells);
  }
  return { rows, columns };
}

export interface ParsedTableRow {
  cells: InlineNode[][];
  columns: number;
}

/**
 * Parses exactly one Markdown table row. Escaped pipes stay inside their cell;
 * a delimiter row or multi-line input is never a valid translated row.
 */
export function parseTableRowMarkdown(line: string): ParsedTableRow | null {
  const trimmed = line.trim();
  if (!trimmed || /[\r\n]/.test(trimmed)) {
    return null;
  }
  let value = trimmed;
  if (value.startsWith('|')) {
    value = value.slice(1);
  }
  if (value.endsWith('|') && !value.endsWith('\\|')) {
    value = value.slice(0, -1);
  }
  const parts: string[] = [];
  let current = '';
  for (let index = 0; index < value.length; index += 1) {
    const char = value[index];
    if (char === '\\' && value[index + 1] === '|') {
      current += '\\|';
      index += 1;
      continue;
    }
    if (char === '|') {
      parts.push(current);
      current = '';
      continue;
    }
    current += char;
  }
  parts.push(current);
  if (parts.every((part) => /^:?-+:?$/.test(part.trim()))) {
    return null;
  }
  return {
    cells: parts.map((part) => fromMarkdownInline(part.trim())),
    columns: parts.length,
  };
}

function imageAltSource(image: ImageBlock, lang: LangCode): string {
  return image.alt[lang]?.text ?? '';
}

function contextUnits(
  model: BilingualDocument,
  unitOrder: number,
  sourceLang: LangCode,
  contextBlocks: number,
): { before: string[]; after: string[] } {
  if (contextBlocks <= 0) {
    return { before: [], after: [] };
  }
  const units = collectUnits(model);
  const sources = units.map((unit) => unitSourceText(model, unit, sourceLang));
  const sourceIndex = units.findIndex((unit) => unit.order === unitOrder);
  if (sourceIndex < 0) {
    return { before: [], after: [] };
  }
  const before: string[] = [];
  const after: string[] = [];
  for (let index = Math.max(0, sourceIndex - contextBlocks); index < sourceIndex; index += 1) {
    const value = sources[index];
    if (value) {
      before.push(value);
    }
  }
  for (let index = sourceIndex + 1; index <= Math.min(units.length - 1, sourceIndex + contextBlocks); index += 1) {
    const value = sources[index];
    if (value) {
      after.push(value);
    }
  }
  return { before, after };
}

export function unitSourceText(
  model: BilingualDocument,
  unit: TranslationUnit,
  lang: LangCode,
): string | null {
  if (unit.kind === 'code-block') {
    const node = findNode(model, unit.id);
    if (!node || node.type !== 'codeBlock') {
      return null;
    }
    return node.langs[lang]?.text ?? '';
  }
  if (unit.kind === 'leaf') {
    const node = findNode(model, unit.id);
    if (!node || !isLeafBlock(node)) {
      return null;
    }
    if (node.attrs?.frontmatter === true) {
      return inlineToPlainText(node.langs[lang]?.content ?? []);
    }
    return inlineToMarkdown(node.langs[lang]?.content ?? []);
  }
  if (unit.kind === 'table') {
    const table = findNode(model, unit.id);
    if (!table || table.type !== 'table') {
      return null;
    }
    return tableToMarkdown(model, table, lang);
  }
  if (unit.kind === 'table-row') {
    const row = findNode(model, unit.id);
    if (!row || row.type !== 'tableRow') {
      return null;
    }
    const table = findTableForRow(model, unit.id);
    return markdownTableRow(tableRowCells(row), lang, table ? tableWidth(table) : unit.blockIds.length);
  }
  const image = findNode(model, unit.id);
  if (!image || image.type !== 'image') {
    return null;
  }
  return imageAltSource(image, lang);
}

export function buildUnitSnapshot(
  model: BilingualDocument,
  unitId: string,
  sourceLang: LangCode,
  targetLang: LangCode,
): UnitSnapshot | null {
  const unit = findUnit(model, unitId);
  if (!unit) {
    return null;
  }
  const source = unitSourceText(model, unit, sourceLang);
  if (source === null || source.trim().length === 0) {
    return null;
  }
  const sourceRevisions: number[] = [];
  const targetRevisions: number[] = [];
  for (const blockId of unit.blockIds) {
    const node = findNode(model, blockId);
    if (!node) {
      return null;
    }
    if (node.type === 'image') {
      sourceRevisions.push(node.alt[sourceLang]?.revision ?? 0);
      targetRevisions.push(node.alt[targetLang]?.revision ?? 0);
    } else if (node.type === 'codeBlock') {
      sourceRevisions.push(node.langs[sourceLang]?.revision ?? 0);
      targetRevisions.push(node.langs[targetLang]?.revision ?? 0);
    } else if (isLeafBlock(node)) {
      sourceRevisions.push(node.langs[sourceLang]?.revision ?? 0);
      targetRevisions.push(node.langs[targetLang]?.revision ?? 0);
    }
  }
  return {
    unit,
    sourceLang,
    targetLang,
    source,
    sourceRevisions,
    targetRevisions,
    sourceHash: sha256(source),
  };
}

export function buildPreparedRequest(
  model: BilingualDocument,
  unitId: string,
  sourceLang: LangCode,
  targetLang: LangCode,
  contextBlocks: number,
  correction?: string,
  documentTitle?: string,
  force = false,
): PreparedRequest | null {
  const snapshot = buildUnitSnapshot(model, unitId, sourceLang, targetLang);
  if (!snapshot) {
    return null;
  }
  const context = contextUnits(model, snapshot.unit.order, sourceLang, contextBlocks);
  const header = snapshot.unit.kind === 'table-row'
    ? tableHeaderMarkdown(model, snapshot.unit.id, sourceLang)
    : '';
  const tableContext = snapshot.unit.kind === 'table-row'
    ? {
        table: {
          header,
          rowIndex: snapshot.unit.table?.rowIndex ?? 0,
          isHeader: snapshot.unit.table?.isHeader ?? false,
          columns: parseTableRowMarkdown(header)?.columns ?? snapshot.unit.blockIds.length,
        },
      }
    : {};
  const request: TranslationRequest = {
    unit: {
      id: snapshot.unit.id,
      kind: snapshot.unit.kind,
      blockIds: [...snapshot.unit.blockIds],
      blockType: snapshot.unit.blockType,
      ...(snapshot.unit.attrs ? { attrs: snapshot.unit.attrs } : {}),
    },
    sourceLang,
    targetLang,
    source: snapshot.source,
    sourceRevision: Math.max(0, ...snapshot.sourceRevisions),
    sourceHash: snapshot.sourceHash,
    context: {
      ...(documentTitle ? { title: documentTitle } : {}),
      before: context.before,
      after: context.after,
      ...tableContext,
    },
    ...(correction ? { correction } : {}),
  };
  return {
    request,
    unit: snapshot.unit,
    sourceRevisions: snapshot.sourceRevisions,
    targetRevisions: snapshot.targetRevisions,
    force,
    contextHash: header ? sha256(header) : undefined,
  };
}

/** True when source text exceeds the hard per-unit limit. */
export function isTooLarge(source: string): boolean {
  return source.length > 12000;
}

/** True when a source holds only non-alphanumeric ASCII characters (whitespace included). */
export function isPassthroughSource(source: string): boolean {
  const value = source.trim();
  return value.length > 0 && !/[^\x00-\x7F]/.test(value) && !/[A-Za-z0-9]/.test(value);
}
