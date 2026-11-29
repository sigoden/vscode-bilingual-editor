import { describe, expect, it } from 'vitest';
import { applyEditBatch } from '../../src/document/patch';
import { deriveStatus } from '../../src/document/status';
import type { LeafBlock } from '../../src/document/model';
import { blocksToLogical, revisionMapFromBlocks, type LogicalNode } from '../../webview/src/editor/logical';
import { diffLogical } from '../../webview/src/editor/diff';
import { documentWith, paragraph, slot } from '../factories';

function clone(nodes: LogicalNode[]): LogicalNode[] {
  return JSON.parse(JSON.stringify(nodes)) as LogicalNode[];
}

describe('webview edit to host flow', () => {
  it('applies a typed content change and marks the other side stale', () => {
    const doc = documentWith([
      paragraph('b_one', {
        en: slot('Hello', { origin: 'user' }),
        'zh-CN': slot('你好', { origin: 'ai', derivedFrom: { lang: 'en', revision: 1 } }),
      }),
    ]);
    const previous = blocksToLogical(doc.blocks, 'en');
    const next = clone(previous);
    next[0]!.content = [{ type: 'text', text: 'Hello!' }];
    const diff = diffLogical(previous, next, revisionMapFromBlocks(doc.blocks, 'en'), 'en');
    const result = applyEditBatch(doc, diff.ops, { primaryLang: 'en', secondaryLang: 'zh-CN' });
    expect(result.accepted).toBe(1);
    const leaf = result.model.blocks[0] as LeafBlock;
    expect(leaf.langs.en).toMatchObject({ revision: 2, origin: 'user', derivedFrom: null });
    expect(leaf.langs['zh-CN']?.revision).toBe(1);
    expect(deriveStatus(leaf, 'en', 'zh-CN')).toBe('manual');
    expect(result.contentChanges[0]).toMatchObject({
      blockId: 'b_one',
      lang: 'en',
      targetLang: 'zh-CN',
      sourceEmpty: false,
    });
  });

  it('applies a split into two blocks and creates a slot for the new leaf', () => {
    const doc = documentWith([paragraph('b_one', { en: slot('Hello') })]);
    const previous = blocksToLogical(doc.blocks, 'en');
    const next = clone(previous);
    next[0]!.content = [{ type: 'text', text: 'Hel' }];
    next.push({ id: 'b_two', type: 'paragraph', attrs: {}, content: [{ type: 'text', text: 'lo' }] });
    const diff = diffLogical(previous, next, revisionMapFromBlocks(doc.blocks, 'en'), 'en');
    const result = applyEditBatch(doc, diff.ops, { primaryLang: 'en', secondaryLang: 'zh-CN' });
    expect(result.accepted).toBeGreaterThan(0);
    expect(result.model.blocks.map((block) => block.id)).toEqual(['b_one', 'b_two']);
    const second = result.model.blocks[1] as LeafBlock;
    expect(second.langs.en).toMatchObject({ revision: 1, origin: 'user' });
    expect(second.langs.en?.content).toEqual([{ type: 'text', text: 'lo' }]);
  });

  it('reorders blocks without changing revisions', () => {
    const doc = documentWith([
      paragraph('b_a', { en: slot('A', { revision: 2 }) }),
      paragraph('b_b', { en: slot('B', { revision: 3 }) }),
    ]);
    const previous = blocksToLogical(doc.blocks, 'en');
    const next = clone(previous).reverse();
    const diff = diffLogical(previous, next, revisionMapFromBlocks(doc.blocks, 'en'), 'en');
    expect(diff.ops.some((op) => op.kind === 'move')).toBe(true);
    const result = applyEditBatch(doc, diff.ops, { primaryLang: 'en', secondaryLang: 'zh-CN' });
    expect(result.model.blocks.map((block) => block.id)).toEqual(['b_b', 'b_a']);
    expect((result.model.blocks[0] as LeafBlock).langs.en?.revision).toBe(3);
    expect((result.model.blocks[1] as LeafBlock).langs.en?.revision).toBe(2);
  });
});
