import { describe, expect, it } from 'vitest';
import { applyEditBatch, canAutoTranslate } from '../../src/document/patch';
import { deriveStatus } from '../../src/document/status';
import type { LeafBlock } from '../../src/document/model';
import { inlineToPlainText } from '../../src/document/model';
import {
  applyValidatedTranslation,
  checkGuard,
  sourceAsValidatedOutput,
  validateUnitOutput,
} from '../../src/translation/guard';
import { buildPreparedRequest, isPassthroughSource } from '../../src/translation/units';
import { blocksToLogical, revisionMapFromBlocks, type LogicalNode } from '../../webview/src/editor/logical';
import { diffLogical } from '../../webview/src/editor/diff';
import { documentWith, codeBlock, paragraph, slot, textSlot } from '../factories';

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

  it('updates only the edited language of a code block', () => {
    const doc = documentWith([
      codeBlock(
        'b_code',
        {
          en: textSlot('const a = 1;'),
          'zh-CN': textSlot('const a = 1;', { origin: 'ai', derivedFrom: { lang: 'en', revision: 1 } }),
        },
        { language: 'ts' },
      ),
    ]);
    const previous = blocksToLogical(doc.blocks, 'en');
    const next = clone(previous);
    next[0]!.text = 'const a = 2;';
    const diff = diffLogical(previous, next, revisionMapFromBlocks(doc.blocks, 'en'), 'en');
    const result = applyEditBatch(doc, diff.ops, { primaryLang: 'en', secondaryLang: 'zh-CN' });
    expect(result.contentChanges).toHaveLength(1);
    expect(result.contentChanges[0]).toMatchObject({ lang: 'en', targetLang: 'zh-CN', revision: 2 });
    expect(blocksToLogical(result.model.blocks, 'en')[0]?.text).toBe('const a = 2;');
    expect(blocksToLogical(result.model.blocks, 'zh-CN')[0]?.text).toBe('const a = 1;');
    expect(diff.revisionUpdates.get('b_code')).toBe(2);
  });

  it('mirrors punctuation-only text into the target without a provider', () => {
    const doc = documentWith([paragraph('b_one', { en: slot('!!!') })]);
    expect(isPassthroughSource('!!!')).toBe(true);
    const prepared = buildPreparedRequest(doc, 'b_one', 'en', 'zh-CN', 0);
    expect(prepared).not.toBeNull();
    if (!prepared) {
      return;
    }
    const validation = sourceAsValidatedOutput(doc, { ...prepared, passthrough: true });
    expect(validation.ok).toBe(true);
    if (!validation.value) {
      return;
    }
    const applied = applyValidatedTranslation(doc, prepared, validation.value);
    const leaf = applied.model.blocks[0] as LeafBlock;
    expect(inlineToPlainText(leaf.langs['zh-CN']?.content ?? [])).toBe('!!!');
    expect(leaf.langs['zh-CN']?.derivedFrom).toEqual({ lang: 'en', revision: 1 });
  });
});

describe('explicit write-back into the primary side', () => {
  function reverseDoc() {
    return documentWith([
      paragraph('b_one', {
        en: slot('Original English', { revision: 3, origin: 'import' }),
        'zh-CN': slot('修改后的中文', { revision: 2, origin: 'user' }),
      }),
    ]);
  }

  function preparedFor(doc: ReturnType<typeof reverseDoc>, force: boolean) {
    const prepared = buildPreparedRequest(doc, 'b_one', 'zh-CN', 'en', 0, undefined, undefined, force);
    if (!prepared) {
      throw new Error('No prepared request');
    }
    return prepared;
  }

  it('requires a forced request because the primary slot holds imported text', () => {
    const doc = reverseDoc();
    const leaf = doc.blocks[0] as LeafBlock;
    expect(canAutoTranslate(leaf, 'en')).toBe(false);

    const prepared = preparedFor(doc, true);
    expect(prepared.force).toBe(true);
    expect(prepared.request).toMatchObject({
      sourceLang: 'zh-CN',
      targetLang: 'en',
      source: '修改后的中文',
    });
    expect(
      checkGuard({
        model: doc,
        prepared,
        alive: true,
        currentTaskId: 5,
        latestTaskId: 5,
      }),
    ).toBeNull();
  });

  it('writes the translation into the primary slot and keeps the typed source', () => {
    const doc = reverseDoc();
    const prepared = preparedFor(doc, true);
    const validation = validateUnitOutput(doc, prepared, 'Rewritten English');
    expect(validation.ok).toBe(true);
    expect(validation.value).toBeDefined();
    if (!validation.value) {
      return;
    }
    const applied = applyValidatedTranslation(doc, prepared, validation.value);
    const leaf = applied.model.blocks[0] as LeafBlock;
    expect(leaf.langs.en).toMatchObject({
      origin: 'ai',
      derivedFrom: { lang: 'zh-CN', revision: 2 },
    });
    expect(inlineToPlainText(leaf.langs.en?.content ?? [])).toBe('Rewritten English');
    expect(leaf.langs['zh-CN']).toEqual((doc.blocks[0] as LeafBlock).langs['zh-CN']);
    expect(deriveStatus(leaf, 'en', 'zh-CN')).toBe('synced');
  });

  it('still rejects late results after a source or target takeover', () => {
    const doc = reverseDoc();
    const prepared = preparedFor(doc, true);
    const sourceChanged = documentWith([
      paragraph('b_one', {
        en: slot('Original English', { revision: 3, origin: 'import' }),
        'zh-CN': slot('Another Chinese text', { revision: 2, origin: 'user' }),
      }),
    ]);
    expect(
      checkGuard({ model: sourceChanged, prepared, alive: true, currentTaskId: 5, latestTaskId: 5 }),
    ).toBe('source-hash-mismatch');
    const targetChanged = documentWith([
      paragraph('b_one', {
        en: slot('Manually edited', { revision: 4, origin: 'user' }),
        'zh-CN': slot('修改后的中文', { revision: 2, origin: 'user' }),
      }),
    ]);
    expect(
      checkGuard({ model: targetChanged, prepared, alive: true, currentTaskId: 5, latestTaskId: 5 }),
    ).toBe('target-takeover');
  });

  it('overwrites a table row only when the request is forced', () => {
    const doc = documentWith([
      {
        id: 'b_table',
        type: 'table',
        children: [
          {
            id: 'b_row',
            type: 'tableRow',
            children: [
              {
                id: 'b_cell_a',
                type: 'tableCell',
                langs: {
                  en: slot('Name', { revision: 2, origin: 'import' }),
                  'zh-CN': slot('名称', { revision: 2, origin: 'user' }),
                },
              },
              {
                id: 'b_cell_b',
                type: 'tableCell',
                langs: {
                  en: slot('Action', { revision: 2, origin: 'import' }),
                  'zh-CN': slot('操作', { revision: 2, origin: 'user' }),
                },
              },
            ],
          },
        ],
      },
    ]);
    const forced = buildPreparedRequest(doc, 'b_row', 'zh-CN', 'en', 0, undefined, undefined, true);
    const notForced = buildPreparedRequest(doc, 'b_row', 'zh-CN', 'en', 0);
    if (!forced || !notForced) {
      throw new Error('No prepared request');
    }
    const validation = validateUnitOutput(doc, forced, '| Name | Action |');
    expect(validation.ok).toBe(true);
    if (!validation.value) {
      return;
    }
    const forcedResult = applyValidatedTranslation(doc, forced, validation.value);
    expect(forcedResult.changedBlocks.map((block) => block.id)).toEqual(['b_row']);
    const table = forcedResult.model.blocks[0];
    if (table?.type !== 'table' || table.children[0]?.type !== 'tableRow') {
      throw new Error('No table row');
    }
    for (const cell of table.children[0].children) {
      if (cell.type === 'tableCell') {
        expect(cell.langs.en).toMatchObject({
          origin: 'ai',
          derivedFrom: { lang: 'zh-CN', revision: 2 },
        });
      }
    }
    const skipped = applyValidatedTranslation(doc, notForced, validation.value);
    const skippedTable = skipped.model.blocks[0];
    if (skippedTable?.type !== 'table' || skippedTable.children[0]?.type !== 'tableRow') {
      throw new Error('No table row');
    }
    for (const cell of skippedTable.children[0].children) {
      if (cell.type === 'tableCell') {
        expect(cell.langs.en?.origin).toBe('import');
      }
    }
  });
});
