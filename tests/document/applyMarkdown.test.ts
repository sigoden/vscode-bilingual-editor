import { describe, expect, it } from 'vitest';
import type { ContainerBlock, ImageBlock, LeafBlock } from '../../src/document/model';
import { documentToMarkdown } from '../../src/document/markdown/export';
import { markdownToDocument } from '../../src/document/markdown/import';
import {
  EmptyMarkdownSourceError,
  previewMarkdownSync,
} from '../../src/document/sync/applyMarkdown';
import { documentWith, codeBlock, heading, paragraph, slot, textSlot } from '../factories';

const NOW = '2026-02-01T00:00:00.000Z';

function target(value: string): ReturnType<typeof slot> {
  return slot(value, {
    origin: 'ai',
    derivedFrom: { lang: 'en', revision: 1 },
  });
}

describe('markdown source sync', () => {
  it('keeps the document unchanged when the Markdown has not changed', () => {
    const model = documentWith([
      heading('b_title', 1, { en: slot('Title'), 'zh-CN': target('标题') }),
      paragraph('b_body', { en: slot('Hello'), 'zh-CN': target('你好') }),
    ]);

    const result = previewMarkdownSync(model, '# Title\n\nHello\n', {
      sourceLang: 'en',
      now: NOW,
    });

    expect(result.changed).toBe(false);
    expect(result.summary).toEqual({
      unchanged: 2,
      updated: 0,
      added: 0,
      removed: 0,
      outdated: 0,
    });
    expect(result.model.blocks.map((block) => block.id)).toEqual(['b_title', 'b_body']);
    expect(result.model.meta.updatedAt).toBe(NOW);
  });

  it('syncs code block source text and leaves the target slot for retranslation', () => {
    const model = documentWith([
      codeBlock(
        'b_code',
        {
          en: textSlot('const a = 1;'),
          'zh-CN': textSlot('const a = 1;', {
            origin: 'ai',
            derivedFrom: { lang: 'en', revision: 1 },
          }),
        },
        { language: 'ts' },
      ),
    ]);

    const result = previewMarkdownSync(model, '```ts\nconst a = 2;\n```\n', {
      sourceLang: 'en',
      now: NOW,
    });

    expect(result.changed).toBe(true);
    const block = result.model.blocks[0];
    expect(block?.type === 'codeBlock' ? block.langs.en : undefined).toMatchObject({
      text: 'const a = 2;',
      revision: 2,
      origin: 'import',
      derivedFrom: null,
    });
    expect(block?.type === 'codeBlock' ? block.langs['zh-CN']?.text : undefined).toBe('const a = 1;');
    expect(result.summary.outdated).toBe(1);
    expect(result.translationUnitIds).toEqual(['b_code']);
  });

  it('keeps the recorded source Markdown path after a sync', () => {
    const model = documentWith([
      paragraph('b_p', { en: slot('Hello'), 'zh-CN': target('你好') }),
    ]);
    model.meta.sourceMarkdownPath = 'docs/source.md';

    const result = previewMarkdownSync(model, 'Hello world\n', {
      sourceLang: 'en',
      now: NOW,
    });

    expect(result.changed).toBe(true);
    expect(result.model.meta.sourceMarkdownPath).toBe('docs/source.md');
  });

  it('imports frontmatter as a translatable block and updates end-of-line metadata', () => {
    const model = documentWith([
      paragraph('b_p', { en: slot('Hello'), 'zh-CN': target('你好') }),
    ]);

    const source = '---\r\nname: demo\r\n---\r\n\r\nHello\r\n';
    const imported = previewMarkdownSync(model, source, { sourceLang: 'en', now: NOW });
    expect(imported.model.meta).not.toHaveProperty('frontmatter');
    expect(imported.model.meta.eol).toBe('crlf');
    expect(imported.model.blocks.map((block) => block.type)).toEqual(['paragraph', 'paragraph']);
    expect(imported.translationUnitIds).toHaveLength(1);
    expect(documentToMarkdown(imported.model, 'en')).toBe(source);

    const cleared = previewMarkdownSync(imported.model, 'Hello\n', {
      sourceLang: 'en',
      now: NOW,
    });
    expect(cleared.model.blocks.map((block) => block.type)).toEqual(['paragraph']);
    expect(cleared.model.meta.eol).toBeUndefined();
  });

  it('tracks leading and trailing whitespace of the source Markdown', () => {
    const model = documentWith([
      paragraph('b_p', { en: slot('Hello'), 'zh-CN': target('你好') }),
    ]);

    const noNewline = previewMarkdownSync(model, 'Hello', { sourceLang: 'en', now: NOW });
    expect(noNewline.model.meta.leadingWhitespace).toBeUndefined();
    expect(noNewline.model.meta.eofWhitespace).toBe('');
    expect(documentToMarkdown(noNewline.model, 'en')).toBe('Hello');

    const extraBlankLines = previewMarkdownSync(noNewline.model, '\n\nHello\n  \n', {
      sourceLang: 'en',
      now: NOW,
    });
    expect(extraBlankLines.model.meta.leadingWhitespace).toBe('\n\n');
    expect(extraBlankLines.model.meta.eofWhitespace).toBe('\n  \n');
    expect(documentToMarkdown(extraBlankLines.model, 'en')).toBe('\n\nHello\n  \n');
  });

  it('updates an edited paragraph in place and keeps its translation', () => {
    const model = documentWith([
      paragraph('b_p', { en: slot('Hello'), 'zh-CN': target('你好') }),
    ]);

    const result = previewMarkdownSync(model, 'Hello world\n', {
      sourceLang: 'en',
      now: NOW,
    });

    expect(result.changed).toBe(true);
    expect(result.summary).toEqual({
      unchanged: 0,
      updated: 1,
      added: 0,
      removed: 0,
      outdated: 1,
    });
    expect(result.translationUnitIds).toEqual(['b_p']);
    const block = result.model.blocks[0] as LeafBlock;
    expect(block.id).toBe('b_p');
    expect(block.langs.en?.revision).toBe(2);
    expect(block.langs['zh-CN']).toEqual(target('你好'));
    expect(model.blocks[0]).toMatchObject({
      langs: { en: { revision: 1 } },
    });
  });

  it('preserves surrounding blocks when a paragraph is inserted', () => {
    const model = documentWith([
      paragraph('b_a', { en: slot('Alpha'), 'zh-CN': target('阿尔法') }),
      paragraph('b_b', { en: slot('Beta'), 'zh-CN': target('贝塔') }),
    ]);

    const result = previewMarkdownSync(model, 'Alpha\n\nInserted\n\nBeta\n', {
      sourceLang: 'en',
      now: NOW,
    });

    expect(result.summary).toEqual({
      unchanged: 2,
      updated: 0,
      added: 1,
      removed: 0,
      outdated: 0,
    });
    expect(result.model.blocks.map((block) => block.id).slice(0, 3)).toEqual([
      'b_a',
      expect.stringMatching(/^b_/),
      'b_b',
    ]);
    expect(result.translationUnitIds).toEqual([(result.model.blocks[1] as LeafBlock).id]);
    expect(result.model.blocks[0]).toMatchObject({ id: 'b_a', langs: { 'zh-CN': { content: [{ text: '阿尔法' }] } } });
    expect((result.model.blocks[1] as LeafBlock).langs['zh-CN']).toBeUndefined();
    expect(result.model.blocks[2]).toMatchObject({ id: 'b_b', langs: { 'zh-CN': { content: [{ text: '贝塔' }] } } });
  });

  it('removes blocks that are no longer in the source', () => {
    const model = documentWith([
      paragraph('b_a', { en: slot('Alpha'), 'zh-CN': target('阿尔法') }),
      paragraph('b_b', { en: slot('Beta'), 'zh-CN': target('贝塔') }),
    ]);

    const result = previewMarkdownSync(model, 'Alpha\n', {
      sourceLang: 'en',
      now: NOW,
    });

    expect(result.summary).toEqual({
      unchanged: 1,
      updated: 0,
      added: 0,
      removed: 1,
      outdated: 0,
    });
    expect(result.model.blocks.map((block) => block.id)).toEqual(['b_a']);
  });

  it('does not pair unequal gaps, avoiding a wrong translation attachment', () => {
    const model = documentWith([
      paragraph('b_a', { en: slot('Alpha'), 'zh-CN': target('阿尔法') }),
      paragraph('b_b', { en: slot('Beta'), 'zh-CN': target('贝塔') }),
    ]);

    const result = previewMarkdownSync(model, 'Alpha\n\nInserted\n\nBeta changed\n', {
      sourceLang: 'en',
      now: NOW,
    });

    expect(result.summary).toEqual({
      unchanged: 1,
      updated: 0,
      added: 2,
      removed: 1,
      outdated: 0,
    });
    expect(result.model.blocks.map((block) => block.id)).not.toContain('b_b');
    expect(result.model.blocks).toHaveLength(3);
  });

  it('recurses into lists and keeps item translations', () => {
    const list: ContainerBlock = {
      id: 'b_list',
      type: 'bulletList',
      children: [
        {
          id: 'b_item_1',
          type: 'listItem',
          children: [
            paragraph('b_p1', { en: slot('One'), 'zh-CN': target('一') }),
          ],
        },
        {
          id: 'b_item_2',
          type: 'listItem',
          children: [
            paragraph('b_p2', { en: slot('Two'), 'zh-CN': target('二') }),
          ],
        },
      ],
    };
    const model = documentWith([list]);

    const result = previewMarkdownSync(model, '- One\n- Two changed\n', {
      sourceLang: 'en',
      now: NOW,
    });

    expect(result.summary.updated).toBe(1);
    expect(result.summary.unchanged).toBe(1);
    expect(result.summary.outdated).toBe(1);
    const merged = result.model.blocks[0] as ContainerBlock;
    expect(merged.id).toBe('b_list');
    const items = merged.children as ContainerBlock[];
    const firstItem = items[0]!;
    const secondItem = items[1]!;
    expect(firstItem.id).toBe('b_item_1');
    expect(secondItem.id).toBe('b_item_2');
    expect((firstItem.children[0] as LeafBlock).id).toBe('b_p1');
    const secondParagraph = secondItem.children[0] as LeafBlock;
    expect(secondParagraph.id).toBe('b_p2');
    expect(secondParagraph.langs.en?.revision).toBe(2);
    expect(secondParagraph.langs['zh-CN']).toEqual(target('二'));
  });

  it('recurses into tables and keeps unchanged cell translations', () => {
    const table: ContainerBlock = {
      id: 'b_table',
      type: 'table',
      attrs: { align: [null, null] },
      children: [
        {
          id: 'b_row',
          type: 'tableRow',
          children: [
            {
              id: 'b_cell_1',
              type: 'tableCell',
              attrs: { header: true },
              langs: { en: slot('Name'), 'zh-CN': target('名称') },
            },
            {
              id: 'b_cell_2',
              type: 'tableCell',
              attrs: { header: true },
              langs: { en: slot('Value'), 'zh-CN': target('值') },
            },
          ],
        },
      ],
    };
    const model = documentWith([table]);

    const result = previewMarkdownSync(model, '| Name changed | Value |\n| --- | --- |\n', {
      sourceLang: 'en',
      now: NOW,
    });

    expect(result.summary.updated).toBe(1);
    expect(result.summary.unchanged).toBe(1);
    expect(result.summary.outdated).toBe(1);
    const mergedTable = result.model.blocks[0] as ContainerBlock;
    expect(mergedTable.id).toBe('b_table');
    const mergedRow = mergedTable.children[0] as ContainerBlock;
    expect(mergedRow.id).toBe('b_row');
    const firstCell = mergedRow.children[0] as LeafBlock;
    const secondCell = mergedRow.children[1] as LeafBlock;
    expect(firstCell.id).toBe('b_cell_1');
    expect(firstCell.langs.en?.revision).toBe(2);
    expect(secondCell.id).toBe('b_cell_2');
    expect(secondCell.langs.en?.revision).toBe(1);
    expect(secondCell.langs['zh-CN']).toEqual(target('值'));
  });

  it('keeps table cells when a row is inserted into a webview-created table', () => {
    const cell = (
      id: string,
      text: string,
      translation: string,
      header = false,
    ): LeafBlock => ({
      id,
      type: 'tableCell',
      attrs: { colspan: 1, rowspan: 1, ...(header ? { header: true } : {}) },
      langs: { en: slot(text), 'zh-CN': target(translation) },
    });
    const table: ContainerBlock = {
      id: 'b_table',
      type: 'table',
      attrs: { align: [null, null] },
      children: [
        {
          id: 'b_row_header',
          type: 'tableRow',
          children: [cell('b_h1', 'Command', '命令', true), cell('b_h2', 'Description', '描述', true)],
        },
        {
          id: 'b_row_doc',
          type: 'tableRow',
          children: [cell('b_c1', 'New Document', '新文档'), cell('b_c2', 'Create a file.', '创建文件。')],
        },
        {
          id: 'b_row_import',
          type: 'tableRow',
          children: [cell('b_c3', 'Import Markdown', '导入 Markdown'), cell('b_c4', 'Convert a file.', '转换文件。')],
        },
      ],
    };
    const model = documentWith([table]);

    const result = previewMarkdownSync(
      model,
      [
        '| Command | Description |',
        '| --- | --- |',
        '| New Document | Create a file. |',
        '| Sync from Markdown | Apply changes. |',
        '| Import Markdown | Convert a file. |',
        '',
      ].join('\n'),
      { sourceLang: 'en', now: NOW },
    );

    expect(result.summary).toEqual({
      unchanged: 6,
      updated: 0,
      added: 2,
      removed: 0,
      outdated: 0,
    });
    expect(result.translationUnitIds).toEqual(['b_table']);
    const mergedTable = result.model.blocks[0] as ContainerBlock;
    expect(mergedTable.id).toBe('b_table');
    const rows = mergedTable.children as ContainerBlock[];
    expect(rows.map((row) => row.id).slice(0, 2)).toEqual(['b_row_header', 'b_row_doc']);
    expect(rows[0]!.children.map((block) => block.id)).toEqual(['b_h1', 'b_h2']);
    expect((rows[1]!.children[0] as LeafBlock).id).toBe('b_c1');
    expect((rows[2]!.children[0] as LeafBlock).id).not.toBe('b_c3');
    expect((rows[3]!.children[0] as LeafBlock).id).toBe('b_c3');
    expect((rows[1]!.children[0] as LeafBlock).attrs).toMatchObject({
      colspan: 1,
      rowspan: 1,
    });
    expect((rows[1]!.children[0] as LeafBlock).langs['zh-CN']).toEqual(target('新文档'));
  });

  it('does not bump the source revision when only a heading level changes', () => {
    const model = documentWith([
      heading('b_title', 1, { en: slot('Title'), 'zh-CN': target('标题') }),
    ]);

    const result = previewMarkdownSync(model, '## Title\n', {
      sourceLang: 'en',
      now: NOW,
    });

    expect(result.summary.updated).toBe(1);
    expect(result.summary.outdated).toBe(0);
    expect(result.translationUnitIds).toEqual([]);
    const block = result.model.blocks[0] as LeafBlock;
    expect(block.id).toBe('b_title');
    expect(block.attrs?.level).toBe(2);
    expect(block.langs.en?.revision).toBe(1);
  });

  it('updates image alt text without losing its translation', () => {
    const image: ImageBlock = {
      id: 'b_image',
      type: 'image',
      attrs: { src: 'diagram.png' },
      alt: {
        en: { text: 'diagram', revision: 1, origin: 'import', derivedFrom: null },
        'zh-CN': {
          text: '图',
          revision: 1,
          origin: 'ai',
          derivedFrom: { lang: 'en', revision: 1 },
        },
      },
    };
    const model = documentWith([image]);

    const result = previewMarkdownSync(model, '![new diagram](diagram.png)\n', {
      sourceLang: 'en',
      now: NOW,
    });

    expect(result.summary.updated).toBe(1);
    expect(result.summary.outdated).toBe(1);
    expect(result.translationUnitIds).toEqual(['b_image']);
    const merged = result.model.blocks[0] as ImageBlock;
    expect(merged.id).toBe('b_image');
    expect(merged.alt.en).toEqual({
      text: 'new diagram',
      revision: 2,
      origin: 'import',
      derivedFrom: null,
    });
    expect(merged.alt['zh-CN']).toEqual(image.alt['zh-CN']);
  });

  it('keeps manual translations untouched', () => {
    const model = documentWith([
      paragraph('b_p', {
        en: slot('Hello'),
        'zh-CN': slot('你好', { origin: 'user' }),
      }),
    ]);

    const result = previewMarkdownSync(model, 'Hello world\n', {
      sourceLang: 'en',
      now: NOW,
    });

    expect(result.summary.updated).toBe(1);
    expect(result.summary.outdated).toBe(0);
    expect((result.model.blocks[0] as LeafBlock).langs['zh-CN']).toEqual(
      slot('你好', { origin: 'user' }),
    );
  });

  it('is a no-op after exporting the source side to Markdown', () => {
    const imported = markdownToDocument('# Title\n\nHello **world**.\n', {
      lang: 'en',
      secondaryLang: 'zh-CN',
      now: NOW,
    });

    const result = previewMarkdownSync(imported, documentToMarkdown(imported, 'en'), {
      sourceLang: 'en',
      now: NOW,
    });

    expect(result.changed).toBe(false);
    expect(result.model.blocks.map((block) => block.id)).toEqual(
      imported.blocks.map((block) => block.id),
    );
  });

  it('rejects an empty Markdown source when the document has blocks', () => {
    const model = documentWith([
      paragraph('b_p', { en: slot('Hello'), 'zh-CN': target('你好') }),
    ]);

    expect(() =>
      previewMarkdownSync(model, '   \n', { sourceLang: 'en', now: NOW }),
    ).toThrow(EmptyMarkdownSourceError);
  });

  it('rejects a source language that is not configured for the document', () => {
    const model = documentWith([
      paragraph('b_p', { en: slot('Hello'), 'zh-CN': target('你好') }),
    ]);

    expect(() =>
      previewMarkdownSync(model, 'Bonjour\n', { sourceLang: 'fr', now: NOW }),
    ).toThrow(/not configured/);
  });

  it('keeps list spacing through an unchanged sync', () => {
    const source = [
      '- One',
      '',
      '  ```bash',
      '  echo hi',
      '  ```',
      '',
      '  After the code.',
      '',
      '- Two',
      '',
    ].join('\n');
    const imported = markdownToDocument(source, { lang: 'en', secondaryLang: 'zh-CN', now: NOW });

    const result = previewMarkdownSync(imported, source, {
      sourceLang: 'en',
      now: NOW,
    });

    expect(result.changed).toBe(false);
    expect(documentToMarkdown(result.model, 'en')).toBe(source);
    const list = result.model.blocks[0] as ContainerBlock;
    expect(list.children[1]?.attrs).toMatchObject({ blankBefore: 1 });
    expect((list.children[0] as ContainerBlock).children[1]?.attrs).toMatchObject({
      blankBefore: 1,
    });
  });

  it('keeps list spacing after editing an item', () => {
    const imported = markdownToDocument('- One\n\n- Two\n', { lang: 'en', secondaryLang: 'zh-CN', now: NOW });

    const result = previewMarkdownSync(imported, '- One changed\n\n- Two\n', {
      sourceLang: 'en',
      now: NOW,
    });

    expect(result.changed).toBe(true);
    expect(documentToMarkdown(result.model, 'en')).toBe('- One changed\n\n- Two\n');
  });

  it('keeps multiple blank lines after a re-sync', () => {
    const source = 'A\n\n\n- One\n\n\n- Two\n\n\nB\n\n\n';
    const imported = markdownToDocument(source, { lang: 'en', secondaryLang: 'zh-CN', now: NOW });

    const result = previewMarkdownSync(imported, source, { sourceLang: 'en', now: NOW });

    expect(result.changed).toBe(false);
    expect(documentToMarkdown(result.model, 'en')).toBe(source);
  });
});
