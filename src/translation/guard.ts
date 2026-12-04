import type { BlockNode, BilingualDocument, ImageBlock, InlineNode, LeafBlock, TextSlot } from '../document/model';
import { inlineToPlainText, isLeafBlock, plainTextToInline } from '../document/model';
import { walkBlocks } from '../document/ids';
import { commentSyntaxFor, sameCodeSkeleton } from '../document/code/comments';
import { inlineToMarkdown } from '../document/inline/toMarkdown';
import { validateInlineTranslation, checkLengthDeviation } from '../document/inline/validate';
import { canAutoTranslate } from '../document/patch';
import { cloneModel } from '../document/serialize';
import type { PreparedRequest } from './translator';
import { findUnit, parseTableMarkdown, parseTableRowMarkdown, sha256, unitSourceText } from './units';

export interface GuardInput {
  model: BilingualDocument;
  prepared: PreparedRequest;
  alive: boolean;
  currentTaskId: number;
  latestTaskId: number;
}

export type GuardFailure =
  | 'session-disposed'
  | 'unit-missing'
  | 'source-revision-mismatch'
  | 'source-hash-mismatch'
  | 'target-takeover'
  | 'superseded';

export function checkGuard(input: GuardInput): GuardFailure | null {
  if (!input.alive) {
    return 'session-disposed';
  }
  if (input.currentTaskId !== input.latestTaskId) {
    return 'superseded';
  }
  const unit = findUnit(input.model, input.prepared.unit.id);
  if (!unit || unit.kind !== input.prepared.unit.kind || unit.blockIds.length !== input.prepared.unit.blockIds.length) {
    return 'unit-missing';
  }
  if (!unit.blockIds.every((id, index) => id === input.prepared.unit.blockIds[index])) {
    return 'unit-missing';
  }
  const expectedTable = input.prepared.unit.table;
  if (expectedTable) {
    if (
      !unit.table ||
      unit.table.rowIndex !== expectedTable.rowIndex ||
      unit.table.isHeader !== expectedTable.isHeader ||
      unit.table.headerBlockIds.length !== expectedTable.headerBlockIds.length ||
      !unit.table.headerBlockIds.every((id, index) => id === expectedTable.headerBlockIds[index])
    ) {
      return 'unit-missing';
    }
  }

  const nodes = input.prepared.unit.blockIds
    .map((id) => findNode(input.model, id))
    .filter((node): node is BlockNode => node !== undefined);
  if (nodes.length !== input.prepared.unit.blockIds.length) {
    return 'unit-missing';
  }
  if (input.prepared.unit.kind === 'image-alt' && nodes.some((node) => node.type !== 'image')) {
    return 'unit-missing';
  }
  if (input.prepared.unit.kind === 'code-block' && nodes.some((node) => node.type !== 'codeBlock')) {
    return 'unit-missing';
  }
  if (
    (input.prepared.unit.kind === 'table' || input.prepared.unit.kind === 'table-row') &&
    nodes.some((node) => node.type !== 'tableCell')
  ) {
    return 'unit-missing';
  }
  if (input.prepared.unit.kind === 'leaf' && nodes.some((node) => !isLeafBlock(node) || node.type === 'tableCell')) {
    return 'unit-missing';
  }

  const sourceRevisions: number[] = [];
  const targetRevisions: number[] = [];
  for (const node of nodes) {
    if (node.type === 'image') {
      sourceRevisions.push(node.alt[input.prepared.request.sourceLang]?.revision ?? 0);
      targetRevisions.push(node.alt[input.prepared.request.targetLang]?.revision ?? 0);
    } else if (node.type === 'codeBlock') {
      sourceRevisions.push(node.langs[input.prepared.request.sourceLang]?.revision ?? 0);
      targetRevisions.push(node.langs[input.prepared.request.targetLang]?.revision ?? 0);
    } else if (isLeafBlock(node)) {
      sourceRevisions.push(node.langs[input.prepared.request.sourceLang]?.revision ?? 0);
      targetRevisions.push(node.langs[input.prepared.request.targetLang]?.revision ?? 0);
    }
  }
  if (!sameArray(sourceRevisions, input.prepared.sourceRevisions)) {
    return 'source-revision-mismatch';
  }
  if (!sameArray(targetRevisions, input.prepared.targetRevisions)) {
    return 'target-takeover';
  }

  const currentSource = unitSourceText(input.model, unit, input.prepared.request.sourceLang);
  if (currentSource === null || sha256(currentSource) !== input.prepared.request.sourceHash) {
    return 'source-hash-mismatch';
  }
  return null;
}

function sameArray(a: number[], b: number[]): boolean {
  return a.length === b.length && a.every((value, index) => value === b[index]);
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

export type ValidatedOutput =
  | { kind: 'inline'; nodes: InlineNode[] }
  | { kind: 'table'; rows: InlineNode[][][] }
  | { kind: 'tableRow'; cells: InlineNode[][] }
  | { kind: 'text'; text: string };

export interface OutputValidation {
  ok: boolean;
  reason?: string;
  value?: ValidatedOutput;
}

function stripCodeFence(value: string): string {
  const fenced = /^\s*```[^\n]*\n([\s\S]*?)\n?```\s*$/.exec(value);
  if (fenced && fenced[1] !== undefined) {
    return fenced[1];
  }
  const tildes = /^\s*~~~[^\n]*\n([\s\S]*?)\n?~~~\s*$/.exec(value);
  if (tildes && tildes[1] !== undefined) {
    return tildes[1];
  }
  return value;
}

function trimBlankLines(value: string): string {
  return value.replace(/^\n+/, '').replace(/\n+$/, '');
}

export function validateUnitOutput(
  model: BilingualDocument,
  prepared: PreparedRequest,
  output: string,
): OutputValidation {
  if (prepared.unit.kind === 'code-block') {
    const node = findNode(model, prepared.unit.id);
    if (!node || node.type !== 'codeBlock') {
      return { ok: false, reason: 'code-missing' };
    }
    const source = node.langs[prepared.request.sourceLang]?.text ?? '';
    const candidate = trimBlankLines(stripCodeFence(output));
    if (candidate.trim().length === 0) {
      if (source.trim().length === 0) {
        return { ok: true, value: { kind: 'text', text: '' } };
      }
      return { ok: false, reason: 'empty-output' };
    }
    const syntax = commentSyntaxFor(node.attrs.language);
    if (!sameCodeSkeleton(source, candidate, syntax)) {
      return { ok: false, reason: 'code-skeleton-mismatch' };
    }
    return { ok: true, value: { kind: 'text', text: candidate } };
  }

  if (prepared.unit.kind === 'image-alt') {
    const trimmed = output.trim();
    if (!trimmed) {
      return { ok: false, reason: 'empty-output' };
    }
    if (/^```/.test(trimmed)) {
      return { ok: false, reason: 'fenced-output' };
    }
    const source = findNode(model, prepared.unit.id);
    const sourceText = source?.type === 'image' ? source.alt[prepared.request.sourceLang]?.text ?? '' : '';
    if (checkLengthDeviation(sourceText, trimmed)) {
      return { ok: false, reason: 'length-mismatch' };
    }
    return { ok: true, value: { kind: 'text', text: trimmed } };
  }

  if (prepared.unit.kind === 'table-row') {
    const parsed = parseTableRowMarkdown(output);
    if (!parsed) {
      return { ok: false, reason: 'table-row-shape' };
    }
    const expectedColumns = prepared.request.context.table?.columns ?? prepared.unit.blockIds.length;
    if (parsed.columns !== expectedColumns) {
      return { ok: false, reason: 'table-column-count' };
    }
    const rowIndex = prepared.unit.table?.rowIndex ?? 0;
    // A ragged row is padded in the source and output, but only real cells are written.
    for (let column = 0; column < prepared.unit.blockIds.length; column += 1) {
      const blockId = prepared.unit.blockIds[column];
      const outputCell = parsed.cells[column];
      if (!blockId || !outputCell) {
        return { ok: false, reason: 'table-shape' };
      }
      const node = findNode(model, blockId);
      if (!node || !isLeafBlock(node)) {
        return { ok: false, reason: 'table-missing' };
      }
      const sourceContent = node.langs[prepared.request.sourceLang]?.content ?? [];
      if (sourceContent.length === 0) {
        if (outputCell.length > 0) {
          return { ok: false, reason: 'table-empty-cell' };
        }
        continue;
      }
      const cellValidation = validateInlineTranslation(sourceContent, inlineToMarkdown(outputCell));
      if (!cellValidation.ok) {
        const detail = cellValidation.reason ?? 'invalid';
        return { ok: false, reason: `table-cell-invalid:r${rowIndex + 1}c${column + 1}:${detail}` };
      }
      parsed.cells[column] = cellValidation.nodes ?? [];
    }
    return { ok: true, value: { kind: 'tableRow', cells: parsed.cells } };
  }

  if (prepared.unit.kind === 'table') {
    const table = findNode(model, prepared.unit.id);
    if (!table || table.type !== 'table') {
      return { ok: false, reason: 'table-missing' };
    }
    const parsed = parseTableMarkdown(output);
    if (!parsed) {
      return { ok: false, reason: 'table-shape' };
    }
    const sourceRows = table.children.filter((row) => row.type === 'tableRow');
    if (sourceRows.length !== parsed.rows.length) {
      return { ok: false, reason: 'table-row-count' };
    }
    for (let rowIndex = 0; rowIndex < sourceRows.length; rowIndex += 1) {
      const sourceRow = sourceRows[rowIndex];
      const outputRow = parsed.rows[rowIndex];
      if (!sourceRow || sourceRow.type !== 'tableRow' || !outputRow) {
        return { ok: false, reason: 'table-shape' };
      }
      if (sourceRow.children.length !== outputRow.length) {
        return { ok: false, reason: 'table-column-count' };
      }
      for (let column = 0; column < sourceRow.children.length; column += 1) {
        const cell = sourceRow.children[column];
        const outputCell = outputRow[column];
        if (!cell || cell.type !== 'tableCell' || !outputCell) {
          return { ok: false, reason: 'table-shape' };
        }
        const sourceContent = cell.langs[prepared.request.sourceLang]?.content ?? [];
        if (sourceContent.length === 0) {
          if (outputCell.length > 0) {
            return { ok: false, reason: 'table-empty-cell' };
          }
          continue;
        }
        const cellValidation = validateInlineTranslation(sourceContent, inlineToMarkdown(outputCell));
        if (!cellValidation.ok) {
          const detail = cellValidation.reason ?? 'invalid';
          return {
            ok: false,
            reason: `table-cell-invalid:r${rowIndex + 1}c${column + 1}:${detail}`,
          };
        }
        outputRow[column] = cellValidation.nodes ?? [];
      }
    }
    if (sourceRows.length === 0) {
      return { ok: false, reason: 'table-empty' };
    }
    return { ok: true, value: { kind: 'table', rows: parsed.rows } };
  }

  const leaf = findNode(model, prepared.unit.id);
  if (!leaf || !isLeafBlock(leaf)) {
    return { ok: false, reason: 'leaf-missing' };
  }
  const source = leaf.langs[prepared.request.sourceLang]?.content ?? [];
  if (leaf.attrs?.frontmatter === true) {
    const trimmed = output.trim();
    if (!trimmed) {
      return { ok: false, reason: 'empty-output' };
    }
    const lengthIssue = checkLengthDeviation(inlineToPlainText(source), trimmed);
    if (lengthIssue) {
      return { ok: false, reason: lengthIssue };
    }
    return { ok: true, value: { kind: 'inline', nodes: plainTextToInline(trimmed) } };
  }
  const validation = validateInlineTranslation(source, output);
  if (!validation.ok) {
    return { ok: false, reason: validation.reason };
  }
  return { ok: true, value: { kind: 'inline', nodes: validation.nodes ?? [] } };
}

/**
 * Builds validated output straight from the source slots, for units where no
 * linguistic translation is needed. Provider-shaped markdown checks (such as
 * the table delimiter row rule) cannot reject the source text this way.
 */
export function sourceAsValidatedOutput(
  model: BilingualDocument,
  prepared: PreparedRequest,
): OutputValidation {
  const sourceLang = prepared.request.sourceLang;
  const sourceContent = (id: string): InlineNode[] | null => {
    const node = findNode(model, id);
    return node && isLeafBlock(node) ? cloneModel(node.langs[sourceLang]?.content ?? []) : null;
  };

  if (prepared.unit.kind === 'code-block') {
    const code = findNode(model, prepared.unit.id);
    if (code?.type !== 'codeBlock') {
      return { ok: false, reason: 'code-missing' };
    }
    return { ok: true, value: { kind: 'text', text: code.langs[sourceLang]?.text ?? '' } };
  }

  if (prepared.unit.kind === 'image-alt') {
    const image = findNode(model, prepared.unit.id);
    if (image?.type !== 'image') {
      return { ok: false, reason: 'image-missing' };
    }
    return { ok: true, value: { kind: 'text', text: image.alt[sourceLang]?.text ?? '' } };
  }

  if (prepared.unit.kind === 'table-row') {
    const cells: InlineNode[][] = [];
    for (const blockId of prepared.unit.blockIds) {
      const content = sourceContent(blockId);
      if (!content) {
        return { ok: false, reason: 'table-missing' };
      }
      cells.push(content);
    }
    return { ok: true, value: { kind: 'tableRow', cells } };
  }

  if (prepared.unit.kind === 'table') {
    const table = findNode(model, prepared.unit.id);
    if (!table || table.type !== 'table') {
      return { ok: false, reason: 'table-missing' };
    }
    const rows: InlineNode[][][] = [];
    for (const row of table.children) {
      if (row.type !== 'tableRow') {
        return { ok: false, reason: 'table-shape' };
      }
      const cells: InlineNode[][] = [];
      for (const cell of row.children) {
        if (cell.type !== 'tableCell') {
          return { ok: false, reason: 'table-shape' };
        }
        cells.push(cloneModel(cell.langs[sourceLang]?.content ?? []));
      }
      rows.push(cells);
    }
    return { ok: true, value: { kind: 'table', rows } };
  }

  const nodes = sourceContent(prepared.unit.id);
  if (!nodes) {
    return { ok: false, reason: 'leaf-missing' };
  }
  return { ok: true, value: { kind: 'inline', nodes } };
}

export interface ApplyTranslationResult {
  model: BilingualDocument;
  changedBlocks: BlockNode[];
  targetLang: string;
}

export function applyValidatedTranslation(
  model: BilingualDocument,
  prepared: PreparedRequest,
  value: ValidatedOutput,
): ApplyTranslationResult {
  const root = cloneModel(model);
  const changed: BlockNode[] = [];
  const targetLang = prepared.request.targetLang;

  if (prepared.unit.kind === 'code-block' && value.kind === 'text') {
    const node = findNode(root, prepared.unit.blockIds[0] ?? '');
    if (node?.type === 'codeBlock') {
      if (prepared.force || canAutoTranslate(node, targetLang)) {
        const existing = node.langs[targetLang];
        node.langs[targetLang] = {
          text: value.text,
          revision: (existing?.revision ?? 0) + 1,
          origin: 'ai',
          derivedFrom: {
            lang: prepared.request.sourceLang,
            revision: prepared.sourceRevisions[0] ?? 0,
          },
        };
        changed.push(node);
      }
    }
    return { model: root, changedBlocks: changed, targetLang };
  }

  if (prepared.unit.kind === 'image-alt' && value.kind === 'text') {
    for (const blockId of prepared.unit.blockIds) {
      const node = findNode(root, blockId);
      if (node?.type !== 'image') {
        continue;
      }
      const existing = node.alt[targetLang];
      node.alt[targetLang] = {
        text: value.text,
        revision: (existing?.revision ?? 0) + 1,
        origin: 'ai',
        derivedFrom: { lang: prepared.request.sourceLang, revision: prepared.sourceRevisions[0] ?? 0 },
      };
      changed.push(node);
    }
    return { model: root, changedBlocks: changed, targetLang };
  }

  if (prepared.unit.kind === 'table-row' && value.kind === 'tableRow') {
    const row = findNode(root, prepared.unit.id);
    if (!row || row.type !== 'tableRow') {
      return { model: root, changedBlocks: [], targetLang };
    }
    prepared.unit.blockIds.forEach((blockId, index) => {
      const node = findNode(root, blockId);
      if (!node || !isLeafBlock(node)) {
        return;
      }
      if (!prepared.force && !canAutoTranslate(node, targetLang)) {
        return;
      }
      const content = value.cells[index];
      if (!content) {
        return;
      }
      const existing = node.langs[targetLang];
      node.langs[targetLang] = {
        content,
        revision: (existing?.revision ?? 0) + 1,
        origin: 'ai',
        derivedFrom: {
          lang: prepared.request.sourceLang,
          revision: prepared.sourceRevisions[index] ?? 0,
        },
      };
    });
    changed.push(row);
    return { model: root, changedBlocks: changed, targetLang };
  }

  if (prepared.unit.kind === 'table' && value.kind === 'table') {
    const flat = value.rows.flat();
    prepared.unit.blockIds.forEach((blockId, index) => {
      const node = findNode(root, blockId);
      if (!node || !isLeafBlock(node)) {
        return;
      }
      const content = flat[index];
      if (!content) {
        return;
      }
      const existing = node.langs[targetLang];
      node.langs[targetLang] = {
        content,
        revision: (existing?.revision ?? 0) + 1,
        origin: 'ai',
        derivedFrom: { lang: prepared.request.sourceLang, revision: prepared.sourceRevisions[index] ?? 0 },
      };
      changed.push(node);
    });
    return { model: root, changedBlocks: changed, targetLang };
  }

  if (prepared.unit.kind === 'leaf' && value.kind === 'inline') {
    const node = findNode(root, prepared.unit.blockIds[0] ?? '');
    if (node && isLeafBlock(node)) {
      const existing = node.langs[targetLang];
      node.langs[targetLang] = {
        content: value.nodes,
        revision: (existing?.revision ?? 0) + 1,
        origin: 'ai',
        derivedFrom: { lang: prepared.request.sourceLang, revision: prepared.sourceRevisions[0] ?? 0 },
      };
      changed.push(node);
    }
  }

  return { model: root, changedBlocks: changed, targetLang };
}

export function sourceRevisionFor(
  model: BilingualDocument,
  node: BlockNode,
  lang: string,
): number {
  if (node.type === 'image') {
    return node.alt[lang]?.revision ?? 0;
  }
  if (node.type === 'codeBlock') {
    return node.langs[lang]?.revision ?? 0;
  }
  return isLeafBlock(node) ? node.langs[lang]?.revision ?? 0 : 0;
}

export function targetRevisionFor(
  model: BilingualDocument,
  node: BlockNode,
  lang: string,
): number {
  return sourceRevisionFor(model, node, lang);
}

export function textSlotValue(slot: TextSlot | undefined): string {
  return slot?.text ?? '';
}

export type { ImageBlock, LeafBlock };
