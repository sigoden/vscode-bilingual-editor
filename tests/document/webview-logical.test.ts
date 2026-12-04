import { describe, expect, it } from 'vitest';
import { getSchema } from '@tiptap/core';
import { createExtensions } from '../../webview/src/editor/extensions';
import {
  blocksToLogical,
  editorContentFromModel,
  logicalFromPmDocument,
} from '../../webview/src/editor/logical';
import { diffLogical } from '../../webview/src/editor/diff';
import { documentWith, codeBlock, paragraph, slot, textSlot } from '../factories';
import type { BilingualDocument } from '../../src/document/model';
import { inlineToMarkdown } from '../../src/document/inline/toMarkdown';
import { fromMarkdownInline } from '../../src/document/inline/fromMarkdown';

function richDocument(): BilingualDocument {
  return documentWith([
    {
      id: 'b_heading',
      type: 'heading',
      attrs: { level: 1 },
      langs: { en: slot('Title') },
    },
    paragraph('b_para', { en: slot('Hello **world**') }),
    {
      id: 'b_list',
      type: 'bulletList',
      children: [
        {
          id: 'b_item',
          type: 'listItem',
          children: [paragraph('b_item_para', { en: slot('Item') })],
        },
      ],
    },
    {
      id: 'b_quote',
      type: 'blockquote',
      children: [paragraph('b_quote_para', { en: slot('Quote') })],
    },
    codeBlock('b_code', { en: textSlot('const a = 1;') }, { language: 'ts' }),
    {
      id: 'b_table',
      type: 'table',
      children: [
        {
          id: 'b_row',
          type: 'tableRow',
          children: [
            { id: 'b_cell_a', type: 'tableCell', attrs: { header: true }, langs: { en: slot('A') } },
            { id: 'b_cell_b', type: 'tableCell', attrs: { header: true }, langs: { en: slot('B') } },
          ],
        },
      ],
    },
    {
      id: 'b_image',
      type: 'image',
      attrs: { src: 'x.png' },
      alt: { en: { text: 'Diagram', revision: 1, origin: 'import', derivedFrom: null } },
    },
    {
      id: 'b_raw',
      type: 'raw',
      attrs: { format: 'html', source: '<div>x</div>' },
    },
  ]);
}

describe('webview logical conversion', () => {
  it('round trips the model through ProseMirror JSON', () => {
    const doc = richDocument();
    const content = editorContentFromModel(doc, 'en');
    const logical = logicalFromPmDocument(content);
    const expected = blocksToLogical(doc.blocks, 'en');
    expect(logical).toEqual(expected);
    expect(logical.every((node) => typeof node.id === 'string')).toBe(true);
    const table = logical.find((node) => node.id === 'b_table');
    expect(table?.children?.[0]?.children?.[0]?.content).toBeDefined();
    const image = logical.find((node) => node.id === 'b_image');
    expect(image?.altText).toBe('Diagram');
  });

  it('drops string image dimensions that the document format does not allow', () => {
    const logical = logicalFromPmDocument({
      type: 'doc',
      content: [
        {
          type: 'image',
          attrs: { blockId: 'b_image', src: 'x.png', alt: null, title: null, width: '120', height: '80' },
        },
      ],
    });
    expect(logical[0]).toMatchObject({ id: 'b_image', type: 'image', src: 'x.png' });
    expect(logical[0]?.attrs).not.toHaveProperty('width');
    expect(logical[0]?.attrs).not.toHaveProperty('height');
  });

  it('converts markdown inline content without losing marks', () => {
    const content = fromMarkdownInline('Hello **world**');
    expect(inlineToMarkdown(content)).toBe('Hello **world**');
  });

  it('keeps preserved blank lines through the ProseMirror schema', () => {
    const doc = documentWith([
      {
        id: 'b_list',
        type: 'bulletList',
        attrs: { blankBefore: 2 },
        children: [
          {
            id: 'b_item_one',
            type: 'listItem',
            children: [paragraph('b_item_one_p', { en: slot('One') })],
          },
          {
            id: 'b_item_two',
            type: 'listItem',
            attrs: { blankBefore: 1 },
            children: [paragraph('b_item_two_p', { en: slot('Two') })],
          },
        ],
      },
      {
        id: 'b_after',
        type: 'heading',
        attrs: { level: 1, blankBefore: 0 },
        langs: { en: slot('After') },
      },
    ]);

    const content = editorContentFromModel(doc, 'en');
    const schema = getSchema(createExtensions());
    const stateDoc = schema.nodeFromJSON(content);
    const list = stateDoc.child(0);
    expect(list.attrs.blankBefore).toBe(2);
    expect(list.child(0).attrs.blankBefore).toBe(null);
    expect(list.child(1).attrs.blankBefore).toBe(1);
    expect(stateDoc.child(1).attrs.blankBefore).toBe(0);

    const logical = logicalFromPmDocument(content);
    expect(logical[0]?.attrs).toMatchObject({ blankBefore: 2 });
    expect(logical[0]?.children?.[1]?.attrs).toMatchObject({ blankBefore: 1 });
    expect(logical[1]?.attrs).toMatchObject({ blankBefore: 0 });
  });
});

describe('webview diff', () => {
  it('produces content ops with the previous revision as base', () => {
    const prev = blocksToLogical([paragraph('b_one', { en: slot('Hello', { revision: 3 }) })], 'en');
    const next = blocksToLogical([paragraph('b_one', { en: slot('Hello!', { revision: 3 }) })], 'en');
    const revisions = new Map([['b_one', 3]]);
    const diff = diffLogical(prev, next, revisions, 'en');
    expect(diff.ops).toEqual([
      { kind: 'content', blockId: 'b_one', lang: 'en', baseRevision: 3, content: [{ type: 'text', text: 'Hello!' }] },
    ]);
    expect(diff.revisionUpdates.get('b_one')).toBe(4);
  });

  it('ignores attribute key order when nothing changed', () => {
    const prev = blocksToLogical(
      [
        {
          id: 'b_heading',
          type: 'heading',
          attrs: { level: 1, blankBefore: 2 },
          langs: { en: slot('Title') },
        },
      ],
      'en',
    );
    const next = blocksToLogical(
      [
        {
          id: 'b_heading',
          type: 'heading',
          attrs: { blankBefore: 2, level: 1 },
          langs: { en: slot('Title') },
        },
      ],
      'en',
    );

    expect(diffLogical(prev, next, new Map(), 'en').ops).toEqual([]);
  });

  it('reports insert, move and remove operations', () => {
    const prev = blocksToLogical(
      [paragraph('b_a', { en: slot('A') }), paragraph('b_b', { en: slot('B') })],
      'en',
    );
    const next = blocksToLogical(
      [paragraph('b_b', { en: slot('B') }), paragraph('b_new', { en: slot('C') })],
      'en',
    );
    const diff = diffLogical(prev, next, new Map(), 'en');
    expect(diff.ops.some((op) => op.kind === 'remove' && op.blockId === 'b_a')).toBe(true);
    expect(diff.ops.some((op) => op.kind === 'insert' && op.node.id === 'b_new')).toBe(true);
    expect(diff.ops.some((op) => op.kind === 'move' && op.blockId === 'b_b')).toBe(true);
    const content = diff.ops.filter((op) => op.kind === 'content');
    expect(content).toHaveLength(1);
    expect(content[0]).toMatchObject({ blockId: 'b_new', baseRevision: 0 });
  });

  it('emits a codeBlockText op when only the code text changes', () => {
    const prev = blocksToLogical(
      [codeBlock('b_code', { en: textSlot('const a = 1;') }, { language: 'ts' })],
      'en',
    );
    const next = blocksToLogical(
      [codeBlock('b_code', { en: textSlot('const a = 2;') }, { language: 'ts' })],
      'en',
    );
    const diff = diffLogical(prev, next, new Map([['b_code', 1]]), 'en');
    expect(diff.ops).toEqual([
      {
        kind: 'codeBlockText',
        blockId: 'b_code',
        lang: 'en',
        baseRevision: 1,
        text: 'const a = 2;',
      },
    ]);
    expect(diff.revisionUpdates.get('b_code')).toBe(2);
  });

  it('starts content from revision 0 when a code block becomes a paragraph', () => {
    const prev = blocksToLogical(
      [codeBlock('b_code', { en: textSlot('const a = 1;') }, { language: 'ts' })],
      'en',
    );
    const next = blocksToLogical([paragraph('b_code', { en: slot('Text') })], 'en');
    const diff = diffLogical(prev, next, new Map([['b_code', 5]]), 'en');
    const content = diff.ops.find((op) => op.kind === 'content');
    expect(content).toMatchObject({ blockId: 'b_code', baseRevision: 0 });
    expect(diff.revisionUpdates.get('b_code')).toBe(1);
  });

  it('creates content ops for every cell of an inserted table', () => {
    const prev = blocksToLogical([paragraph('b_one', { en: slot('A') })], 'en');
    const next = [...prev, ...blocksToLogical(richDocument().blocks.filter((block) => block.id === 'b_table'), 'en')];
    const diff = diffLogical(prev, next, new Map([['b_one', 1]]), 'en');
    const contentIds = diff.ops
      .filter((op) => op.kind === 'content')
      .map((op) => (op.kind === 'content' ? op.blockId : ''));
    expect(contentIds).toContain('b_cell_a');
    expect(contentIds).toContain('b_cell_b');
  });
});
