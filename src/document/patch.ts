import type { BlockNode, BilingualDocument, InlineNode, LangCode, LangSlot } from './model';
import { isContainerBlock, isLeafBlock, otherLang } from './model';
import { collectBlockIds, findBlock, walkBlocks } from './ids';
import { isAllowedChild } from './invariants';
import { cloneModel } from './serialize';

export type EditOp =
  | {
      kind: 'content';
      blockId: string;
      lang: LangCode;
      baseRevision: number;
      content: InlineNode[];
    }
  | {
      kind: 'codeBlockText';
      blockId: string;
      lang: LangCode;
      baseRevision: number;
      text: string;
    }
  | { kind: 'insert'; parentId: string | null; index: number; node: BlockNode }
  | { kind: 'remove'; blockId: string }
  | { kind: 'move'; blockId: string; parentId: string | null; index: number }
  | { kind: 'attrs'; blockId: string; patch: Record<string, unknown> }
  | {
      kind: 'retype';
      blockId: string;
      type: 'heading' | 'paragraph' | 'tableCell';
      attrs?: Record<string, unknown>;
    };

export interface ApplyContext {
  primaryLang: LangCode;
  secondaryLang: LangCode;
}

export interface ContentChange {
  blockId: string;
  lang: LangCode;
  targetLang: LangCode;
  revision: number;
  mirrored: boolean;
  sourceEmpty: boolean;
  changedLangs: LangCode[];
}

export interface RejectedOp {
  op: EditOp;
  reason: string;
}

export interface ApplyResult {
  model: BilingualDocument;
  accepted: number;
  structural: boolean;
  rejected: RejectedOp[];
  changedBlocks: string[];
  contentChanges: ContentChange[];
}

function findNode(root: BilingualDocument, id: string): BlockNode | undefined {
  return findBlock(root.blocks, id);
}

function parentTypeOf(root: BilingualDocument, parentId: string | null): string | null | undefined {
  if (parentId === null) {
    return null;
  }
  const parent = findNode(root, parentId);
  return parent ? parent.type : undefined;
}

function childrenOf(root: BilingualDocument, parentId: string | null): BlockNode[] | undefined {
  if (parentId === null) {
    return root.blocks;
  }
  const parent = findNode(root, parentId);
  return parent && isContainerBlock(parent) ? parent.children : undefined;
}

function containsNode(ancestor: BlockNode, possibleDescendantId: string): boolean {
  let found = false;
  const visit = (node: BlockNode) => {
    if (found) {
      return;
    }
    if (node.id === possibleDescendantId) {
      found = true;
      return;
    }
    if ('children' in node) {
      node.children.forEach(visit);
    }
  };
  if ('children' in ancestor) {
    ancestor.children.forEach(visit);
  }
  return found;
}

function removeNode(root: BilingualDocument, blockId: string): BlockNode | undefined {
  const removeFrom = (nodes: BlockNode[]): BlockNode | undefined => {
    for (let index = 0; index < nodes.length; index += 1) {
      const node = nodes[index];
      if (!node) {
        continue;
      }
      if (node.id === blockId) {
        nodes.splice(index, 1);
        return node;
      }
      if ('children' in node) {
        const removed = removeFrom(node.children);
        if (removed) {
          return removed;
        }
      }
    }
    return undefined;
  };
  return removeFrom(root.blocks);
}

function isEmptyContent(content: InlineNode[]): boolean {
  return content.length === 0 || content.every((node) => node.type === 'text' && node.text.trim().length === 0);
}

function applyStructural(root: BilingualDocument, op: EditOp, result: ApplyResult): boolean {
  if (op.kind === 'insert') {
    const parentType = parentTypeOf(root, op.parentId);
    if (parentType === undefined) {
      result.rejected.push({ op, reason: 'parent-missing' });
      return false;
    }
    if (!isAllowedChild(parentType, op.node.type)) {
      result.rejected.push({ op, reason: 'invalid-parent' });
      return false;
    }
    const children = childrenOf(root, op.parentId);
    if (!children) {
      result.rejected.push({ op, reason: 'parent-missing' });
      return false;
    }
    const used = collectBlockIds(root.blocks);
    let duplicate = false;
    walkBlocks([op.node], (node) => {
      if (used.has(node.id)) {
        duplicate = true;
      }
    });
    if (duplicate) {
      result.rejected.push({ op, reason: 'duplicate-id' });
      return false;
    }
    const index = Math.max(0, Math.min(op.index, children.length));
    children.splice(index, 0, cloneModel(op.node));
    result.changedBlocks.push(op.node.id);
    return true;
  }

  if (op.kind === 'remove') {
    if (!removeNode(root, op.blockId)) {
      result.rejected.push({ op, reason: 'missing' });
      return false;
    }
    result.changedBlocks.push(op.blockId);
    return true;
  }

  if (op.kind === 'move') {
    const node = findNode(root, op.blockId);
    if (!node) {
      result.rejected.push({ op, reason: 'missing' });
      return false;
    }
    if (op.parentId === op.blockId || (op.parentId && containsNode(node, op.parentId))) {
      result.rejected.push({ op, reason: 'cycle' });
      return false;
    }
    const parentType = parentTypeOf(root, op.parentId);
    if (parentType === undefined) {
      result.rejected.push({ op, reason: 'parent-missing' });
      return false;
    }
    if (!isAllowedChild(parentType, node.type)) {
      result.rejected.push({ op, reason: 'invalid-parent' });
      return false;
    }
    const targetChildren = childrenOf(root, op.parentId);
    if (!targetChildren) {
      result.rejected.push({ op, reason: 'parent-missing' });
      return false;
    }
    removeNode(root, op.blockId);
    const afterRemoval = childrenOf(root, op.parentId) ?? targetChildren;
    const index = Math.max(0, Math.min(op.index, afterRemoval.length));
    afterRemoval.splice(index, 0, node);
    result.changedBlocks.push(op.blockId);
    return true;
  }

  if (op.kind === 'attrs') {
    const target = findNode(root, op.blockId);
    if (!target) {
      result.rejected.push({ op, reason: 'missing' });
      return false;
    }
    target.attrs = { ...(target.attrs ?? {}), ...op.patch };
    result.changedBlocks.push(op.blockId);
    return true;
  }

  if (op.kind === 'retype') {
    const target = findNode(root, op.blockId);
    if (!target || !isLeafBlock(target) || target.type === 'tableCell') {
      result.rejected.push({ op, reason: 'not-retypable' });
      return false;
    }
    target.type = op.type;
    if (op.attrs) {
      target.attrs = { ...(target.attrs ?? {}), ...op.attrs };
    }
    if (op.type === 'paragraph' && target.attrs) {
      delete target.attrs.level;
    }
    result.changedBlocks.push(op.blockId);
    return true;
  }

  return false;
}

function applyContent(
  root: BilingualDocument,
  op: Extract<EditOp, { kind: 'content' }>,
  ctx: ApplyContext,
  result: ApplyResult,
): boolean {
  const leaf = findNode(root, op.blockId);
  if (!leaf || !isLeafBlock(leaf)) {
    result.rejected.push({ op, reason: 'not-leaf' });
    return false;
  }

  const existing = leaf.langs[op.lang];
  if (existing) {
    if (existing.revision !== op.baseRevision) {
      result.rejected.push({ op, reason: 'stale-revision' });
      return false;
    }
    if (JSON.stringify(existing.content) === JSON.stringify(op.content)) {
      return true;
    }
  } else if (op.baseRevision !== 0) {
    result.rejected.push({ op, reason: 'missing-slot' });
    return false;
  }

  const revision = (existing?.revision ?? 0) + 1;
  const slot: LangSlot = {
    content: cloneModel(op.content),
    revision,
    origin: 'user',
    derivedFrom: null,
  };
  leaf.langs[op.lang] = slot;

  const targetLang = otherLang({ meta: ctx }, op.lang);
  const empty = isEmptyContent(op.content);
  let mirrored = false;
  if (empty) {
    const targetSlot = leaf.langs[targetLang];
    leaf.langs[targetLang] = {
      content: [],
      revision: (targetSlot?.revision ?? 0) + 1,
      origin: 'mirror',
      derivedFrom: { lang: op.lang, revision },
    };
    mirrored = true;
  }

  result.changedBlocks.push(op.blockId);
  result.contentChanges.push({
    blockId: op.blockId,
    lang: op.lang,
    targetLang,
    revision,
    mirrored,
    sourceEmpty: empty,
    changedLangs: mirrored ? [op.lang, targetLang] : [op.lang],
  });
  return true;
}

/**
 * Code blocks keep one text slot per language. `baseRevision` is the slot
 * revision the webview based its edit on; a mismatch rejects the op.
 */
function applyCodeBlockText(
  root: BilingualDocument,
  op: Extract<EditOp, { kind: 'codeBlockText' }>,
  ctx: ApplyContext,
  result: ApplyResult,
): boolean {
  const node = findNode(root, op.blockId);
  if (!node || node.type !== 'codeBlock') {
    result.rejected.push({ op, reason: 'not-code-block' });
    return false;
  }

  const existing = node.langs[op.lang];
  if (existing) {
    if (existing.revision !== op.baseRevision) {
      result.rejected.push({ op, reason: 'stale-revision' });
      return false;
    }
    if (existing.text === op.text) {
      return true;
    }
  } else if (op.baseRevision !== 0) {
    result.rejected.push({ op, reason: 'missing-slot' });
    return false;
  }

  const revision = (existing?.revision ?? 0) + 1;
  node.langs[op.lang] = {
    text: op.text,
    revision,
    origin: 'user',
    derivedFrom: null,
  };

  const targetLang = otherLang({ meta: ctx }, op.lang);
  const empty = op.text.trim().length === 0;
  let mirrored = false;
  if (empty) {
    const targetSlot = node.langs[targetLang];
    node.langs[targetLang] = {
      text: '',
      revision: (targetSlot?.revision ?? 0) + 1,
      origin: 'mirror',
      derivedFrom: { lang: op.lang, revision },
    };
    mirrored = true;
  }

  result.changedBlocks.push(op.blockId);
  result.contentChanges.push({
    blockId: op.blockId,
    lang: op.lang,
    targetLang,
    revision,
    mirrored,
    sourceEmpty: empty,
    changedLangs: mirrored ? [op.lang, targetLang] : [op.lang],
  });
  return true;
}

/**
 * Applies a batch of operations from one webview. Structural operations are
 * validated and applied first, then code-block text and content operations
 * use optimistic checks.
 */
export function applyEditBatch(
  model: BilingualDocument,
  ops: EditOp[],
  ctx: ApplyContext,
): ApplyResult {
  const root = cloneModel(model);
  const result: ApplyResult = {
    model: root,
    accepted: 0,
    structural: false,
    rejected: [],
    changedBlocks: [],
    contentChanges: [],
  };

  const structuralOps = ops.filter(
    (op) => op.kind !== 'content' && op.kind !== 'codeBlockText',
  );
  const codeTextOps = ops.filter(
    (op): op is Extract<EditOp, { kind: 'codeBlockText' }> => op.kind === 'codeBlockText',
  );
  const contentOps = ops.filter((op): op is Extract<EditOp, { kind: 'content' }> => op.kind === 'content');

  for (const op of structuralOps) {
    if (applyStructural(root, op, result)) {
      result.accepted += 1;
      result.structural = true;
    }
  }

  for (const op of codeTextOps) {
    if (applyCodeBlockText(root, op, ctx, result)) {
      result.accepted += 1;
    }
  }

  for (const op of contentOps) {
    if (applyContent(root, op, ctx, result)) {
      result.accepted += 1;
    }
  }

  if (result.accepted > 0) {
    root.meta.updatedAt = new Date().toISOString();
  }
  return result;
}

/**
 * Automatic translation may fill an empty target or refresh a target that was
 * already derived from the other side. A manual translation is left alone
 * until the user explicitly retranslates it. Imported text is normally on the
 * source side; a non-empty target without a derivation link is treated as manual.
 */
export function canAutoTranslate(block: BlockNode, targetLang: LangCode): boolean {
  if (block.type === 'codeBlock') {
    const target = block.langs[targetLang];
    if (!target) {
      return true;
    }
    if (target.text.trim().length === 0) {
      return true;
    }
    return target.derivedFrom !== null;
  }
  if (!isLeafBlock(block)) {
    return false;
  }
  const target = block.langs[targetLang];
  if (!target) {
    return true;
  }
  if (isEmptyContent(target.content)) {
    return true;
  }
  return target.derivedFrom !== null;
}

export function blockLanguageContent(leaf: BlockNode, lang: LangCode): InlineNode[] {
  if (!isLeafBlock(leaf)) {
    return [];
  }
  return leaf.langs[lang]?.content ?? [];
}
