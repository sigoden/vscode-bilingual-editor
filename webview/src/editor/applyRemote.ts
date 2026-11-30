import type { Editor } from '@tiptap/core';
import type { Node as PMNodeModel } from '@tiptap/pm/model';
import type { BlockNode, LangCode } from '../../../src/document/model';

import { blocksToLogical, logicalToPm } from './logical';
import type { PMNode } from './schema';

interface NodePosition {
  pos: number;
  node: PMNode & { nodeSize: number };
}

export function findNodePosition(editor: Editor, blockId: string): NodePosition | null {
  let found: NodePosition | null = null;
  editor.state.doc.descendants((node, pos) => {
    if (found) {
      return false;
    }
    if (node.attrs.blockId === blockId) {
      found = { pos, node: node as unknown as PMNode & { nodeSize: number } };
      return false;
    }
    return true;
  });
  return found;
}

export function applyRemoteBlocks(editor: Editor, blocks: BlockNode[], lang: LangCode): number {
  if (blocks.length === 0) {
    return 0;
  }
  const transaction = editor.state.tr;
  let applied = 0;
  const replacements: Array<{ pos: number; size: number; replacement: PMNodeModel }> = [];
  for (const block of blocks) {
    const found = findNodePosition(editor, block.id);
    if (!found) {
      continue;
    }
    const logical = blocksToLogical([block], lang)[0];
    if (!logical) {
      continue;
    }
    replacements.push({
      pos: found.pos,
      size: found.node.nodeSize,
      replacement: editor.schema.nodeFromJSON(logicalToPm(logical)),
    });
  }
  for (const entry of replacements.sort((a, b) => b.pos - a.pos)) {
    transaction.replaceWith(entry.pos, entry.pos + entry.size, entry.replacement);
    applied += 1;
  }
  if (applied > 0) {
    transaction.setMeta('addToHistory', false);
    transaction.setMeta('bilingualRemote', true);
    editor.view.dispatch(transaction);
  }
  return applied;
}

export interface SelectionAnchor {
  blockId: string;
  offset: number;
}

export function captureSelection(editor: Editor): SelectionAnchor | null {
  const { from } = editor.state.selection;
  const resolved = editor.state.doc.resolve(from);
  for (let depth = resolved.depth; depth > 0; depth -= 1) {
    const node = resolved.node(depth);
    const blockId = node.attrs.blockId;
    if (typeof blockId === 'string') {
      let textDepth = depth;
      const child = depth + 1 <= resolved.depth ? resolved.node(depth + 1) : null;
      if (child && (child.type.name === 'paragraph' || child.type.name === 'heading')) {
        textDepth = depth + 1;
      }
      const pos = resolved.before(textDepth);
      return { blockId, offset: Math.max(0, from - (pos + 1)) };
    }
  }
  return null;
}

function textblockPosition(editor: Editor, blockId: string): { pos: number; size: number } | null {
  const found = findNodePosition(editor, blockId);
  if (!found) {
    return null;
  }
  if (found.node.type === 'paragraph' || found.node.type === 'heading' || found.node.type === 'codeBlock') {
    return { pos: found.pos, size: found.node.nodeSize - 2 };
  }
  let result: { pos: number; size: number } | null = null;
  editor.state.doc.nodesBetween(found.pos, found.pos + found.node.nodeSize, (node, pos) => {
    if (result) {
      return false;
    }
    if (node.type.name === 'paragraph' || node.type.name === 'heading') {
      result = { pos, size: node.nodeSize - 2 };
      return false;
    }
    return true;
  });
  return result;
}

export function restoreSelection(editor: Editor, anchor: SelectionAnchor | null): void {
  if (!anchor) {
    return;
  }
  const target = textblockPosition(editor, anchor.blockId);
  if (!target) {
    return;
  }
  const position = target.pos + 1 + Math.min(anchor.offset, Math.max(0, target.size));
  const max = editor.state.doc.content.size;
  const clamped = Math.min(Math.max(1, position), Math.max(1, max - 1));
  editor.commands.setTextSelection(clamped);
}

export function getScrollContainer(editor: Editor): HTMLElement | null {
  return editor.view.dom.closest('.pane-scroll') as HTMLElement | null;
}

export interface ScrollAnchor {
  blockId: string;
  delta: number;
}

// Older sessions persisted only the block id; treat that as a zero offset.
export function normalizeScrollAnchor(
  value: ScrollAnchor | string | null | undefined,
): ScrollAnchor | null {
  if (!value) {
    return null;
  }
  return typeof value === 'string' ? { blockId: value, delta: 0 } : value;
}

const SCROLL_ANCHOR_EDGE = 4;

function isScrollAnchor(element: HTMLElement): boolean {
  // A table carries a model id, but it spans the whole (potentially very long)
  // table. Its rows are much better anchors: both panes share the same row ids,
  // so aligning a row keeps corresponding rows aligned instead of pinning the
  // follower to the top of the entire table.
  return element.tagName !== 'TABLE';
}

function currentScrollAnchor(editor: Editor): ScrollAnchor | null {
  const container = getScrollContainer(editor);
  if (!container) {
    return null;
  }
  const containerTop = container.getBoundingClientRect().top;
  const elements = editor.view.dom.querySelectorAll<HTMLElement>('[data-block-id]');
  for (const element of elements) {
    if (!isScrollAnchor(element)) {
      continue;
    }
    const rect = element.getBoundingClientRect();
    if (rect.bottom > containerTop + SCROLL_ANCHOR_EDGE) {
      return { blockId: element.getAttribute('data-block-id') ?? '', delta: rect.top - containerTop };
    }
  }
  return null;
}

export function captureScroll(editor: Editor): ScrollAnchor | null {
  return currentScrollAnchor(editor);
}

export function topVisibleAnchor(editor: Editor): ScrollAnchor | null {
  return currentScrollAnchor(editor);
}

function alignToAnchor(editor: Editor, anchor: ScrollAnchor): boolean {
  const container = getScrollContainer(editor);
  if (!container) {
    return false;
  }
  const element = editor.view.dom.querySelector<HTMLElement>(
    `[data-block-id="${anchor.blockId}"]`,
  );
  if (!element) {
    return false;
  }
  const delta = element.getBoundingClientRect().top - container.getBoundingClientRect().top;
  container.scrollTop += delta - anchor.delta;
  return true;
}

export function restoreScroll(editor: Editor, anchor: ScrollAnchor | null): void {
  if (!anchor) {
    return;
  }
  alignToAnchor(editor, anchor);
}

export function scrollToAnchor(editor: Editor, anchor: ScrollAnchor | null): boolean {
  if (!anchor) {
    return false;
  }
  return alignToAnchor(editor, anchor);
}

export function ensureBlockIds(editor: Editor, createId: () => string): void {
  const transaction = editor.state.tr;
  const used = new Set<string>();
  let changed = false;
  editor.state.doc.descendants((node, pos) => {
    if (!node.attrs.blockId || node.isText) {
      return true;
    }
    const current = node.attrs.blockId as string;
    if (used.has(current)) {
      const next = createId();
      transaction.setNodeMarkup(pos, undefined, { ...node.attrs, blockId: next });
      used.add(next);
      changed = true;
    } else {
      used.add(current);
    }
    return true;
  });
  if (changed) {
    transaction.setMeta('addToHistory', false);
    editor.view.dispatch(transaction);
  }
}
