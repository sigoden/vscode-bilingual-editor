import { describe, expect, it } from 'vitest';
import { applyEditBatch, canAutoTranslate } from '../../src/document/patch';
import type { EditOp } from '../../src/document/patch';
import { documentWith, codeBlock, paragraph, slot, text, textSlot } from '../factories';
import type { LeafBlock } from '../../src/document/model';

const context = { primaryLang: 'en', secondaryLang: 'zh-CN' };

describe('applyEditBatch content', () => {
  it('bumps the edited revision and clears derivedFrom', () => {
    const doc = documentWith([
      paragraph('b_one', {
        en: slot('Hello'),
        'zh-CN': slot('你好', { origin: 'ai', derivedFrom: { lang: 'en', revision: 1 } }),
      }),
    ]);
    const result = applyEditBatch(
      doc,
      [{ kind: 'content', blockId: 'b_one', lang: 'en', baseRevision: 1, content: text('Hello!') }],
      context,
    );
    expect(result.accepted).toBe(1);
    const leaf = result.model.blocks[0] as LeafBlock;
    expect(leaf.langs.en?.revision).toBe(2);
    expect(leaf.langs.en?.origin).toBe('user');
    expect(leaf.langs.en?.derivedFrom).toBeNull();
    expect(result.contentChanges[0]?.targetLang).toBe('zh-CN');
  });

  it('rejects a stale base revision per block', () => {
    const doc = documentWith([paragraph('b_one', { en: slot('Hello', { revision: 3 }) })]);
    const result = applyEditBatch(
      doc,
      [{ kind: 'content', blockId: 'b_one', lang: 'en', baseRevision: 2, content: text('Nope') }],
      context,
    );
    expect(result.accepted).toBe(0);
    expect(result.rejected[0]?.reason).toBe('stale-revision');
    expect((result.model.blocks[0] as LeafBlock).langs.en?.revision).toBe(3);
  });

  it('mirrors empty content to the other side without a translation candidate', () => {
    const doc = documentWith([
      paragraph('b_one', {
        en: slot('Hello'),
        'zh-CN': slot('你好', { origin: 'ai', derivedFrom: { lang: 'en', revision: 1 } }),
      }),
    ]);
    const result = applyEditBatch(
      doc,
      [{ kind: 'content', blockId: 'b_one', lang: 'en', baseRevision: 1, content: [] }],
      context,
    );
    const leaf = result.model.blocks[0] as LeafBlock;
    expect(result.accepted).toBe(1);
    expect(leaf.langs.en?.revision).toBe(2);
    expect(leaf.langs['zh-CN']?.content).toEqual([]);
    expect(leaf.langs['zh-CN']?.origin).toBe('mirror');
    expect(leaf.langs['zh-CN']?.derivedFrom).toEqual({ lang: 'en', revision: 2 });
    expect(result.contentChanges[0]?.sourceEmpty).toBe(true);
    expect(result.contentChanges[0]?.mirrored).toBe(true);
  });

  it('creates a slot for a newly inserted leaf content op', () => {
    const doc = documentWith([]);
    const ops: EditOp[] = [
      {
        kind: 'insert',
        parentId: null,
        index: 0,
        node: paragraph('b_new', {}),
      },
      { kind: 'content', blockId: 'b_new', lang: 'en', baseRevision: 0, content: text('New') },
    ];
    const result = applyEditBatch(doc, ops, context);
    expect(result.accepted).toBe(2);
    const leaf = result.model.blocks[0] as LeafBlock;
    expect(leaf.langs.en?.revision).toBe(1);
    expect(leaf.langs.en?.content).toEqual(text('New'));
  });
});

describe('applyEditBatch code block text', () => {
  const codeDoc = () =>
    documentWith([
      codeBlock('b_code', { en: textSlot('const a = 1;') }, { language: 'ts' }),
    ]);

  it('updates the language slot and schedules translation', () => {
    const result = applyEditBatch(
      codeDoc(),
      [
        {
          kind: 'codeBlockText',
          blockId: 'b_code',
          lang: 'en',
          baseRevision: 1,
          text: 'const a = 2;',
        },
      ],
      context,
    );
    expect(result.accepted).toBe(1);
    expect(result.structural).toBe(false);
    expect(result.contentChanges).toEqual([
      {
        blockId: 'b_code',
        lang: 'en',
        targetLang: 'zh-CN',
        revision: 2,
        mirrored: false,
        sourceEmpty: false,
        changedLangs: ['en'],
      },
    ]);
    const block = result.model.blocks[0];
    expect(block?.type === 'codeBlock' ? block.langs.en : undefined).toMatchObject({
      text: 'const a = 2;',
      revision: 2,
      origin: 'user',
      derivedFrom: null,
    });
    expect(block?.type === 'codeBlock' ? block.attrs.language : undefined).toBe('ts');
  });

  it('rejects an edit based on a stale revision', () => {
    const result = applyEditBatch(
      codeDoc(),
      [
        {
          kind: 'codeBlockText',
          blockId: 'b_code',
          lang: 'en',
          baseRevision: 5,
          text: 'const a = 2;',
        },
      ],
      context,
    );
    expect(result.accepted).toBe(0);
    expect(result.rejected[0]?.reason).toBe('stale-revision');
    const block = result.model.blocks[0];
    expect(block?.type === 'codeBlock' ? block.langs.en?.text : undefined).toBe('const a = 1;');
  });

  it('mirrors an emptied code block into the other language', () => {
    const result = applyEditBatch(
      codeDoc(),
      [
        {
          kind: 'codeBlockText',
          blockId: 'b_code',
          lang: 'en',
          baseRevision: 1,
          text: '',
        },
      ],
      context,
    );
    expect(result.accepted).toBe(1);
    const block = result.model.blocks[0];
    expect(block?.type === 'codeBlock' ? block.langs['zh-CN'] : undefined).toMatchObject({
      text: '',
      origin: 'mirror',
    });
    expect(result.contentChanges[0]?.mirrored).toBe(true);
  });

  it('rejects an edit that does not target a code block', () => {
    const doc = documentWith([paragraph('b_one', { en: slot('Hello') })]);
    const result = applyEditBatch(
      doc,
      [{ kind: 'codeBlockText', blockId: 'b_one', lang: 'en', baseRevision: 1, text: 'x' }],
      context,
    );
    expect(result.accepted).toBe(0);
    expect(result.rejected[0]?.reason).toBe('not-code-block');
  });
});

describe('applyEditBatch structure', () => {
  it('inserts, moves and removes nested blocks', () => {
    const doc = documentWith([paragraph('b_a', { en: slot('A') }), paragraph('b_b', { en: slot('B') })]);
    const moved = applyEditBatch(doc, [{ kind: 'move', blockId: 'b_b', parentId: null, index: 0 }], context);
    expect(moved.model.blocks.map((node) => node.id)).toEqual(['b_b', 'b_a']);

    const removed = applyEditBatch(moved.model, [{ kind: 'remove', blockId: 'b_a' }], context);
    expect(removed.model.blocks.map((node) => node.id)).toEqual(['b_b']);
    expect(removed.accepted).toBe(1);
  });

  it('rejects a move into its own subtree', () => {
    const doc = documentWith([
      {
        id: 'b_quote',
        type: 'blockquote',
        children: [paragraph('b_inner', { en: slot('x') })],
      },
    ]);
    const result = applyEditBatch(
      doc,
      [{ kind: 'move', blockId: 'b_quote', parentId: 'b_inner', index: 0 }],
      context,
    );
    expect(result.accepted).toBe(0);
    expect(result.rejected[0]?.reason).toBe('cycle');
  });

  it('only auto-writes empty or previously derived targets', () => {
    const doc = documentWith([
      paragraph('b_one', { en: slot('Hello'), 'zh-CN': slot('Manual', { origin: 'user' }) }),
      paragraph('b_two', {
        en: slot('Hello'),
        'zh-CN': slot('Old', { origin: 'ai', derivedFrom: { lang: 'en', revision: 1 } }),
      }),
      paragraph('b_three', { en: slot('Hello') }),
    ]);
    const nodes = doc.blocks as LeafBlock[];
    expect(canAutoTranslate(nodes[0]!, 'zh-CN')).toBe(false);
    expect(canAutoTranslate(nodes[1]!, 'zh-CN')).toBe(true);
    expect(canAutoTranslate(nodes[2]!, 'zh-CN')).toBe(true);
  });

  it('retypes a paragraph to a heading without touching revisions', () => {
    const doc = documentWith([paragraph('b_one', { en: slot('Title') })]);
    const result = applyEditBatch(
      doc,
      [{ kind: 'retype', blockId: 'b_one', type: 'heading', attrs: { level: 2 } }],
      context,
    );
    const block = result.model.blocks[0];
    expect(block?.type).toBe('heading');
    expect(block && block.type === 'heading' ? block.langs.en?.revision : undefined).toBe(1);
  });
});
