import type { EditOp } from '../../../src/document/patch';
import type { InlineNode, LangCode } from '../../../src/document/model';
import type { LogicalNode } from './logical';
import { blockNodeFromLogical } from './logical';

interface FlatInfo {
  node: LogicalNode;
  parentId: string | null;
  index: number;
  depth: number;
  ancestors: string[];
}

function flatten(nodes: LogicalNode[], parentId: string | null = null, depth = 0, ancestors: string[] = []): FlatInfo[] {
  const result: FlatInfo[] = [];
  nodes.forEach((node, index) => {
    result.push({ node, parentId, index, depth, ancestors });
    if (node.children) {
      result.push(...flatten(node.children, node.id, depth + 1, [...ancestors, node.id]));
    }
  });
  return result;
}

function isLeafType(type: string): boolean {
  return type === 'heading' || type === 'paragraph' || type === 'tableCell';
}

function attrsEqual(a: Record<string, unknown>, b: Record<string, unknown>): boolean {
  const aKeys = Object.keys(a);
  const bKeys = Object.keys(b);
  if (aKeys.length !== bKeys.length) {
    return false;
  }
  return aKeys.every(
    (key) =>
      Object.prototype.hasOwnProperty.call(b, key) &&
      JSON.stringify(a[key]) === JSON.stringify(b[key]),
  );
}

function contentEqual(a: InlineNode[] | undefined, b: InlineNode[] | undefined): boolean {
  return JSON.stringify(a ?? []) === JSON.stringify(b ?? []);
}

function collectAddedLeaves(node: LogicalNode, output: LogicalNode[]): void {
  if (isLeafType(node.type) || node.type === 'codeBlock') {
    output.push(node);
  }
  for (const child of node.children ?? []) {
    collectAddedLeaves(child, output);
  }
}

export interface LogicalDiff {
  ops: EditOp[];
  revisionUpdates: Map<string, number>;
}

/**
 * Diffs two logical trees and produces the edit batch for the host. Structural
 * operations are ordered before content operations.
 */
export function diffLogical(
  previous: LogicalNode[],
  next: LogicalNode[],
  revisionMap: Map<string, number>,
  lang: LangCode,
): LogicalDiff {
  const prevFlat = flatten(previous);
  const nextFlat = flatten(next);
  const prevById = new Map(prevFlat.map((entry) => [entry.node.id, entry]));
  const nextById = new Map(nextFlat.map((entry) => [entry.node.id, entry]));

  const removals: FlatInfo[] = [];
  for (const entry of prevFlat) {
    if (nextById.has(entry.node.id)) {
      continue;
    }
    if (entry.ancestors.some((ancestor) => !nextById.has(ancestor))) {
      continue;
    }
    removals.push(entry);
  }

  const additions: FlatInfo[] = [];
  for (const entry of nextFlat) {
    if (prevById.has(entry.node.id)) {
      continue;
    }
    if (entry.ancestors.some((ancestor) => !prevById.has(ancestor))) {
      continue;
    }
    additions.push(entry);
  }

  const moves: FlatInfo[] = [];
  for (const entry of nextFlat) {
    const previousEntry = prevById.get(entry.node.id);
    if (!previousEntry) {
      continue;
    }
    if (previousEntry.parentId !== entry.parentId || previousEntry.index !== entry.index) {
      moves.push(entry);
    }
  }

  const attrsOps: EditOp[] = [];
  const retypeOps: EditOp[] = [];
  const codeTextOps: EditOp[] = [];
  const additionalStructural: EditOp[] = [];
  const revisionUpdates = new Map<string, number>();
  for (const entry of nextFlat) {
    const previousEntry = prevById.get(entry.node.id);
    if (!previousEntry) {
      continue;
    }
    if (previousEntry.node.type !== entry.node.type) {
      if (
        (entry.node.type === 'heading' || entry.node.type === 'paragraph') &&
        (previousEntry.node.type === 'heading' || previousEntry.node.type === 'paragraph')
      ) {
        retypeOps.push({
          kind: 'retype',
          blockId: entry.node.id,
          type: entry.node.type,
          ...(Object.keys(entry.node.attrs).length > 0 ? { attrs: entry.node.attrs } : {}),
        });
      } else {
        additionalStructural.push({ kind: 'remove', blockId: entry.node.id });
        additionalStructural.push({
          kind: 'insert',
          parentId: entry.parentId,
          index: entry.index,
          node: blockNodeFromLogical(entry.node, lang),
        });
        if (entry.node.type === 'codeBlock') {
          revisionUpdates.set(entry.node.id, 1);
        }
      }
      continue;
    }
    if (!attrsEqual(previousEntry.node.attrs, entry.node.attrs)) {
      attrsOps.push({ kind: 'attrs', blockId: entry.node.id, patch: entry.node.attrs });
    }
    // Code block text has one slot per language. Emit a dedicated op so the
    // host can update the slot revision and schedule translation.
    if (
      entry.node.type === 'codeBlock' &&
      previousEntry.node.type === 'codeBlock' &&
      (previousEntry.node.text ?? '') !== (entry.node.text ?? '')
    ) {
      const baseRevision = revisionMap.get(entry.node.id) ?? 0;
      codeTextOps.push({
        kind: 'codeBlockText',
        blockId: entry.node.id,
        lang,
        baseRevision,
        text: entry.node.text ?? '',
      });
      revisionUpdates.set(entry.node.id, baseRevision + 1);
    }
  }

  const contentOps: EditOp[] = [];
  for (const entry of nextFlat) {
    if (!isLeafType(entry.node.type)) {
      continue;
    }
    const previousEntry = prevById.get(entry.node.id);
    if (previousEntry) {
      if (!contentEqual(previousEntry.node.content, entry.node.content)) {
        // A block that used to be another type has no content slot yet, so the
        // edit starts from revision 0 instead of the previous block's revision.
        const baseRevision = isLeafType(previousEntry.node.type)
          ? revisionMap.get(entry.node.id) ?? 0
          : 0;
        contentOps.push({
          kind: 'content',
          blockId: entry.node.id,
          lang,
          baseRevision,
          content: entry.node.content ?? [],
        });
        revisionUpdates.set(entry.node.id, baseRevision + 1);
      }
    }
  }

  for (const addition of additions) {
    const leaves: LogicalNode[] = [];
    collectAddedLeaves(addition.node, leaves);
    for (const leaf of leaves) {
      if (leaf.type === 'codeBlock') {
        revisionUpdates.set(leaf.id, 1);
        continue;
      }
      contentOps.push({
        kind: 'content',
        blockId: leaf.id,
        lang,
        baseRevision: 0,
        content: leaf.content ?? [],
      });
      revisionUpdates.set(leaf.id, 1);
    }
  }

  const ops: EditOp[] = [];
  for (const entry of removals.sort((a, b) => b.depth - a.depth)) {
    ops.push({ kind: 'remove', blockId: entry.node.id });
  }
  for (const entry of additions.sort((a, b) => a.depth - b.depth)) {
    ops.push({
      kind: 'insert',
      parentId: entry.parentId,
      index: entry.index,
      node: blockNodeFromLogical(entry.node, lang),
    });
  }
  for (const entry of moves.sort((a, b) => a.depth - b.depth)) {
    ops.push({
      kind: 'move',
      blockId: entry.node.id,
      parentId: entry.parentId,
      index: entry.index,
    });
  }
  ops.push(...additionalStructural);
  ops.push(...retypeOps);
  ops.push(...attrsOps);
  ops.push(...codeTextOps);
  ops.push(...contentOps);

  return { ops, revisionUpdates };
}
