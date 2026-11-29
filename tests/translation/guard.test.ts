import { describe, expect, it } from 'vitest';
import { applyValidatedTranslation, checkGuard, validateUnitOutput } from '../../src/translation/guard';
import { buildPreparedRequest, sha256 } from '../../src/translation/units';
import { documentWith, paragraph, slot } from '../factories';
import type { LeafBlock } from '../../src/document/model';

function preparedFor(doc: ReturnType<typeof documentWith>, unitId = 'b_one') {
  const prepared = buildPreparedRequest(doc, unitId, 'en', 'zh-CN', 0);
  if (!prepared) {
    throw new Error('No prepared request');
  }
  return prepared;
}

describe('translation guard', () => {
  it('passes when nothing changed', () => {
    const doc = documentWith([paragraph('b_one', { en: slot('Hello') })]);
    const prepared = preparedFor(doc);
    expect(
      checkGuard({
        model: doc,
        prepared,
        alive: true,
        currentTaskId: 1,
        latestTaskId: 1,
      }),
    ).toBeNull();
  });

  it('detects a stale source revision and a reused revision with different text', () => {
    const doc = documentWith([paragraph('b_one', { en: slot('Hello') })]);
    const prepared = preparedFor(doc);
    const changed = documentWith([paragraph('b_one', { en: slot('Hello again', { revision: 2, origin: 'user' }) })]);
    expect(
      checkGuard({ model: changed, prepared, alive: true, currentTaskId: 1, latestTaskId: 1 }),
    ).toBe('source-revision-mismatch');

    const reused = documentWith([paragraph('b_one', { en: slot('Different', { revision: 1, origin: 'user' }) })]);
    expect(
      checkGuard({ model: reused, prepared, alive: true, currentTaskId: 1, latestTaskId: 1 }),
    ).toBe('source-hash-mismatch');
  });

  it('detects target takeover and superseded tasks', () => {
    const doc = documentWith([paragraph('b_one', { en: slot('Hello') })]);
    const prepared = preparedFor(doc);
    const takenOver = documentWith([
      paragraph('b_one', {
        en: slot('Hello'),
        'zh-CN': slot('Mine', { revision: 1, origin: 'user' }),
      }),
    ]);
    expect(
      checkGuard({ model: takenOver, prepared, alive: true, currentTaskId: 1, latestTaskId: 1 }),
    ).toBe('target-takeover');
    expect(
      checkGuard({ model: doc, prepared, alive: true, currentTaskId: 1, latestTaskId: 2 }),
    ).toBe('superseded');
    expect(
      checkGuard({ model: doc, prepared, alive: false, currentTaskId: 1, latestTaskId: 1 }),
    ).toBe('session-disposed');
  });

  it('rejects output that changes links or table shape', () => {
    const doc = documentWith([
      paragraph('b_one', {
        en: {
          content: [
            { type: 'text', text: 'Read ' },
            { type: 'text', text: 'docs', marks: [{ type: 'link', attrs: { href: 'https://a' } }] },
          ],
          revision: 1,
          origin: 'import',
          derivedFrom: null,
        },
      }),
    ]);
    const prepared = preparedFor(doc);
    expect(validateUnitOutput(doc, prepared, 'Lisez [docs](https://b)').ok).toBe(false);

    const tableDoc = documentWith([
      {
        id: 'b_table',
        type: 'table',
        children: [
          {
            id: 'b_row',
            type: 'tableRow',
            children: [
              { id: 'b_c1', type: 'tableCell', langs: { en: slot('A') } },
              { id: 'b_c2', type: 'tableCell', langs: { en: slot('B') } },
            ],
          },
        ],
      },
    ]);
    const tablePrepared = preparedFor(tableDoc, 'b_table');
    expect(validateUnitOutput(tableDoc, tablePrepared, '| A |\n| --- |\n| x |').ok).toBe(false);
    const valid = validateUnitOutput(tableDoc, tablePrepared, '| 甲 | 乙 |\n| --- | --- |');
    expect(valid.ok).toBe(true);
  });

  it('accepts terse CJK cells and applies the whole table', () => {
    const doc = documentWith([
      {
        id: 'b_table',
        type: 'table',
        children: [
          {
            id: 'b_row_head',
            type: 'tableRow',
            children: [
              { id: 'b_head_1', type: 'tableCell', attrs: { header: true }, langs: { en: slot('Description') } },
              { id: 'b_head_2', type: 'tableCell', attrs: { header: true }, langs: { en: slot('Command') } },
            ],
          },
          {
            id: 'b_row_body',
            type: 'tableRow',
            children: [
              { id: 'b_body_1', type: 'tableCell', langs: { en: slot('Create a new document.') } },
              { id: 'b_body_2', type: 'tableCell', langs: { en: slot('Run it.') } },
            ],
          },
        ],
      },
    ]);
    const prepared = preparedFor(doc, 'b_table');
    const output = '| 描述 | 命令 |\n| --- | --- |\n| 创建新文档。 | 运行它。 |';
    const validation = validateUnitOutput(doc, prepared, output);
    expect(validation.ok).toBe(true);
    const applied = applyValidatedTranslation(doc, prepared, validation.value!);
    expect(applied.changedBlocks.map((block) => block.id)).toEqual([
      'b_head_1',
      'b_head_2',
      'b_body_1',
      'b_body_2',
    ]);
    const table = applied.model.blocks[0];
    const cells =
      table?.type === 'table'
        ? table.children.flatMap((row) => ('children' in row ? row.children : []))
        : [];
    expect(cells).toHaveLength(4);
    for (const cell of cells) {
      expect(cell).toMatchObject({
        type: 'tableCell',
        langs: {
          'zh-CN': {
            revision: 1,
            origin: 'ai',
            derivedFrom: { lang: 'en', revision: 1 },
          },
        },
      });
    }
  });

  it('reports the failing table cell coordinates', () => {
    const doc = documentWith([
      {
        id: 'b_table',
        type: 'table',
        children: [
          {
            id: 'b_row',
            type: 'tableRow',
            children: [
              { id: 'b_c1', type: 'tableCell', langs: { en: slot('Command') } },
              { id: 'b_c2', type: 'tableCell', langs: { en: slot('Description') } },
            ],
          },
        ],
      },
    ]);
    const prepared = preparedFor(doc, 'b_table');
    const validation = validateUnitOutput(doc, prepared, '| 命令 | 好 |\n| --- | --- |');
    expect(validation.ok).toBe(false);
    expect(validation.reason).toBe('table-cell-invalid:r1c2:too-short');
  });

  it('accepts terse image alt translations', () => {
    const doc = documentWith([
      {
        id: 'b_img',
        type: 'image',
        attrs: { src: 'logo.png' },
        alt: { en: { text: 'Description', revision: 1, origin: 'import', derivedFrom: null } },
      },
    ]);
    const prepared = preparedFor(doc, 'b_img');
    expect(prepared.unit.kind).toBe('image-alt');
    const validation = validateUnitOutput(doc, prepared, '描述');
    expect(validation.ok).toBe(true);
  });
});

describe('applying validated translation', () => {
  it('writes the target slot with revision and derivedFrom', () => {
    const doc = documentWith([paragraph('b_one', { en: slot('Hello') })]);
    const prepared = preparedFor(doc);
    const validation = validateUnitOutput(doc, prepared, '你好');
    expect(validation.ok).toBe(true);
    const applied = applyValidatedTranslation(doc, prepared, validation.value!);
    const leaf = applied.model.blocks[0] as LeafBlock;
    expect(leaf.langs['zh-CN']).toMatchObject({
      revision: 1,
      origin: 'ai',
      derivedFrom: { lang: 'en', revision: 1 },
    });
    expect(applied.changedBlocks[0]?.id).toBe('b_one');
  });

  it('keeps the previous target when output is invalid', () => {
    const doc = documentWith([
      paragraph('b_one', {
        en: slot('Hello'),
        'zh-CN': slot('你好', { revision: 1, origin: 'ai', derivedFrom: { lang: 'en', revision: 1 } }),
      }),
    ]);
    const prepared = preparedFor(doc);
    const validation = validateUnitOutput(doc, prepared, '```\n```');
    expect(validation.ok).toBe(false);
    expect((doc.blocks[0] as LeafBlock).langs['zh-CN']?.content).toEqual([{ type: 'text', text: '你好' }]);
  });

  it('source and target hashes match after preparation', () => {
    const doc = documentWith([paragraph('b_one', { en: slot('Hello') })]);
    const prepared = preparedFor(doc);
    expect(prepared.request.sourceHash).toBe(sha256('Hello'));
  });
});
