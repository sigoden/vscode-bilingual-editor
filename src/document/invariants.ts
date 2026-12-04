import type { BlockNode, BilingualDocument } from './model';
import { walkBlocks } from './ids';
import { isLeafBlock } from './model';

export interface InvariantIssue {
  code: string;
  message: string;
  blockId?: string;
}

const ALLOWED_CHILDREN: Record<string, string[]> = {
  blockquote: ['heading', 'paragraph', 'blockquote', 'bulletList', 'orderedList', 'table', 'codeBlock', 'horizontalRule', 'image', 'raw'],
  bulletList: ['listItem'],
  orderedList: ['listItem'],
  listItem: ['heading', 'paragraph', 'blockquote', 'bulletList', 'orderedList', 'table', 'codeBlock', 'horizontalRule', 'image', 'raw'],
  table: ['tableRow'],
  tableRow: ['tableCell'],
};

export function isAllowedChild(parentType: string | null, childType: string): boolean {
  if (parentType === null) {
    return !['listItem', 'tableRow', 'tableCell'].includes(childType);
  }
  const allowed = ALLOWED_CHILDREN[parentType];
  return !!allowed && allowed.includes(childType);
}

export function checkInvariants(doc: BilingualDocument): InvariantIssue[] {
  const issues: InvariantIssue[] = [];
  const seen = new Set<string>();

  if (doc.meta.primaryLang === doc.meta.secondaryLang) {
    issues.push({ code: 'same-language', message: 'Primary and secondary language must differ.' });
  }

  walkBlocks(doc.blocks, (node, parent) => {
    if (seen.has(node.id)) {
      issues.push({ code: 'duplicate-id', message: `Duplicate block id ${node.id}.`, blockId: node.id });
    }
    seen.add(node.id);

    if (parent) {
      const allowed = ALLOWED_CHILDREN[parent.type];
      if (!allowed || !allowed.includes(node.type)) {
        issues.push({
          code: 'invalid-child',
          message: `${node.type} is not a valid child of ${parent.type}.`,
          blockId: node.id,
        });
      }
    } else if (node.type === 'listItem' || node.type === 'tableRow' || node.type === 'tableCell') {
      issues.push({
        code: 'orphan-container',
        message: `${node.type} must not appear at the document root.`,
        blockId: node.id,
      });
    }

    if (node.type === 'heading') {
      const level = node.attrs?.level;
      if (typeof level !== 'number' || !Number.isInteger(level) || level < 1 || level > 6) {
        issues.push({
          code: 'invalid-heading-level',
          message: 'Heading level must be an integer from 1 to 6.',
          blockId: node.id,
        });
      }
    }

    if (isLeafBlock(node)) {
      checkLangSlots(node.id, node.langs, issues);
    }

    if (node.type === 'codeBlock') {
      checkLangSlots(node.id, node.langs, issues);
    }

    if (node.type === 'table') {
      const columnCounts = node.children.map((row) => (row.type === 'tableRow' ? row.children.length : 0));
      if (new Set(columnCounts).size > 1) {
        issues.push({ code: 'ragged-table', message: 'Table rows have different column counts.', blockId: node.id });
      }
    }
  });

  return issues;
}

function checkLangSlots(
  blockId: string,
  langs: Partial<Record<string, { revision: number; derivedFrom: { lang: string; revision: number } | null }>>,
  issues: InvariantIssue[],
): void {
  for (const [lang, slot] of Object.entries(langs)) {
    if (!slot) {
      continue;
    }
    if (!/^[A-Za-z]{2,8}(-[A-Za-z0-9]{1,8})*$/.test(lang)) {
      issues.push({ code: 'invalid-lang', message: `Invalid language tag ${lang}.`, blockId });
    }
    if (!Number.isInteger(slot.revision) || slot.revision < 1) {
      issues.push({
        code: 'invalid-revision',
        message: `Slot ${lang} has invalid revision ${slot.revision}.`,
        blockId,
      });
    }
    if (slot.derivedFrom) {
      const source = langs[slot.derivedFrom.lang];
      if (source && slot.derivedFrom.revision > source.revision) {
        issues.push({
          code: 'future-link',
          message: `Slot ${lang} links to a future revision of ${slot.derivedFrom.lang}.`,
          blockId,
        });
      }
    }
  }
}

export function assertInvariants(doc: BilingualDocument): void {
  const issues = checkInvariants(doc);
  if (issues.length > 0) {
    throw new Error(issues.map((issue) => issue.message).join('; '));
  }
}

export function findBlock(blocks: BlockNode[], id: string): BlockNode | undefined {
  let found: BlockNode | undefined;
  walkBlocks(blocks, (node) => {
    if (node.id === id) {
      found = node;
    }
  });
  return found;
}
