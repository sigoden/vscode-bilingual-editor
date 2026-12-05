import { describe, expect, it } from 'vitest';
import {
  applyValidatedTranslation,
  checkGuard,
  sourceAsValidatedOutput,
  validateUnitOutput,
} from '../../src/translation/guard';
import { buildPreparedRequest, sha256 } from '../../src/translation/units';
import { documentWith, codeBlock, paragraph, slot, textSlot } from '../factories';
import { inlineToPlainText } from '../../src/document/model';
import type { BilingualDocument, InlineNode, LeafBlock } from '../../src/document/model';

function preparedFor(doc: BilingualDocument, unitId = 'b_one', force = false) {
  const prepared = buildPreparedRequest(doc, unitId, 'en', 'zh-CN', 0, undefined, undefined, force);
  if (!prepared) {
    throw new Error('No prepared request');
  }
  return prepared;
}

function rowTableDoc(): BilingualDocument {
  return documentWith([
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
            { id: 'b_body_1', type: 'tableCell', langs: { en: slot('Create a new document.', { revision: 4 }) } },
            { id: 'b_body_2', type: 'tableCell', langs: { en: slot('Run it.', { revision: 5 }) } },
          ],
        },
      ],
    },
  ]);
}

function headerDoc(): BilingualDocument {
  const doc = rowTableDoc();
  const table = doc.blocks[0];
  if (table?.type !== 'table') {
    throw new Error('No table');
  }
  return documentWith([{ ...table, children: table.children.slice(0, 1) }]);
}

function withHeaderCellIds(doc: BilingualDocument, id: string): BilingualDocument {
  const table = doc.blocks[0];
  if (table?.type !== 'table') {
    throw new Error('No table');
  }
  const first = table.children[0];
  if (!first || first.type !== 'tableRow') {
    throw new Error('No header row');
  }
  const renamed = { ...first, children: [{ ...first.children[0]!, id }, ...first.children.slice(1)] };
  return documentWith([{ ...table, children: [renamed, ...table.children.slice(1)] }]);
}

function withHeaderText(doc: BilingualDocument, text: string): BilingualDocument {
  const table = doc.blocks[0];
  if (table?.type !== 'table') {
    throw new Error('No table');
  }
  const first = table.children[0];
  if (!first || first.type !== 'tableRow') {
    throw new Error('No header row');
  }
  const cell = first.children[0];
  if (!cell || cell.type !== 'tableCell') {
    throw new Error('No header cell');
  }
  const changed = { ...cell, langs: { en: slot(text) } };
  return documentWith([{ ...table, children: [{ ...first, children: [changed, ...first.children.slice(1)] }, ...table.children.slice(1)] }]);
}

function withTakenOverCell(doc: BilingualDocument): BilingualDocument {
  const table = doc.blocks[0];
  if (table?.type !== 'table') {
    throw new Error('No table');
  }
  const body = table.children[1];
  if (!body || body.type !== 'tableRow') {
    throw new Error('No body row');
  }
  const cell = body.children[1];
  if (!cell || cell.type !== 'tableCell') {
    throw new Error('No body cell');
  }
  const changed = { ...cell, langs: { en: slot('Run it.', { revision: 5 }), 'zh-CN': slot('Mine', { revision: 1, origin: 'user' as const }) } };
  return documentWith([{ ...table, children: [table.children[0]!, { ...body, children: [body.children[0]!, changed] }] }]);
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

  it('drops a row result when the row or its header cells change structurally', () => {
    const doc = rowTableDoc();
    const prepared = preparedFor(doc, 'b_row_body');
    const check = (model: BilingualDocument) =>
      checkGuard({ model, prepared, alive: true, currentTaskId: 1, latestTaskId: 1 });
    expect(check(doc)).toBeNull();
    expect(check(headerDoc())).toBe('unit-missing');
    expect(check(withHeaderCellIds(doc, 'b_head_renamed'))).toBe('unit-missing');
    // Header text is read-only context only; changing it must not drop a row task.
    expect(check(withHeaderText(doc, 'Renamed header'))).toBeNull();
    expect(check(withTakenOverCell(doc))).toBe('target-takeover');
  });

  it('drops a result when a block changes type after preparation', () => {
    const doc = documentWith([paragraph('b_one', { en: slot('Hello') })]);
    const prepared = preparedFor(doc);
    const check = (model: BilingualDocument) =>
      checkGuard({ model, prepared, alive: true, currentTaskId: 1, latestTaskId: 1 });
    expect(check(doc)).toBeNull();
    expect(check(documentWith([codeBlock('b_one', { en: textSlot('Hello') })]))).toBe('unit-missing');
    const retypedHeading = documentWith([
      { id: 'b_one', type: 'heading', attrs: { level: 1 }, langs: { en: slot('Hello') } },
    ]);
    expect(check(retypedHeading)).toBe('unit-missing');
  });

  it('drops a result when the source revision advances after preparation', () => {
    const doc = documentWith([paragraph('b_one', { en: slot('Hello') })]);
    const prepared = preparedFor(doc);
    const advanced = documentWith([paragraph('b_one', { en: slot('Hello', { revision: 2 }) })]);
    expect(
      checkGuard({ model: advanced, prepared, alive: true, currentTaskId: 1, latestTaskId: 1 }),
    ).toBe('source-revision-mismatch');
    expect((advanced.blocks[0] as LeafBlock).langs['zh-CN']).toBeUndefined();
  });

  it('accepts one translated row but rejects an echoed header or delimiter row', () => {
    const doc = rowTableDoc();
    const prepared = preparedFor(doc, 'b_row_body');
    const valid = validateUnitOutput(doc, prepared, '| 创建新文档。 | 运行它。 |');
    expect(valid.ok).toBe(true);
    expect(valid.value).toMatchObject({ kind: 'tableRow' });
    expect(validateUnitOutput(doc, prepared, '| 描述 | 命令 |\n| --- | --- |\n| 新文档 | 运行它。 |').reason).toBe(
      'table-row-shape',
    );
    expect(validateUnitOutput(doc, prepared, '| --- | --- |').reason).toBe('table-row-shape');
  });

  it('round-trips a table row whose inline code contains a pipe', () => {
    const codeContent: InlineNode[] = [
      { type: 'text', text: '--order <round-robin|sequential>', marks: [{ type: 'code' }] },
    ];
    const doc = documentWith([
      {
        id: 'b_table',
        type: 'table',
        children: [
          {
            id: 'b_row_body',
            type: 'tableRow',
            children: [
              { id: 'b_cmd_1', type: 'tableCell', langs: { en: { ...slot(''), content: codeContent } } },
              { id: 'b_cmd_2', type: 'tableCell', langs: { en: slot('默认按轮次交错') } },
            ],
          },
        ],
      },
    ]);
    const prepared = preparedFor(doc, 'b_row_body');
    expect(prepared.request.source).toBe('| `--order <round-robin\\|sequential>` | 默认按轮次交错 |');
    expect(prepared.request.source).toContain('\\|');

    // The model may echo the source verbatim; the escaped pipe must survive round-tripping.
    const validation = validateUnitOutput(doc, prepared, prepared.request.source);
    expect(validation.ok).toBe(true);

    const applied = applyValidatedTranslation(doc, prepared, validation.value!);
    const table = applied.model.blocks[0];
    if (table?.type !== 'table' || table.children[0]?.type !== 'tableRow') {
      throw new Error('No table row');
    }
    const cell = table.children[0].children[0];
    const content = cell?.type === 'tableCell' ? cell.langs['zh-CN']?.content ?? [] : [];
    expect(content).toContainEqual({
      type: 'text',
      text: '--order <round-robin|sequential>',
      marks: [{ type: 'code' }],
    });
  });

  it('reports row cell coordinates, column mismatch and empty source cells', () => {
    const doc = rowTableDoc();
    const prepared = preparedFor(doc, 'b_row_body');
    expect(validateUnitOutput(doc, prepared, '| 命令 | 好 |').reason).toBe(
      'table-cell-invalid:r2c2:too-short',
    );
    expect(validateUnitOutput(doc, prepared, '| 创建新文档。 | 运行它。 | 额外 |').reason).toBe(
      'table-column-count',
    );

    const withEmptyCell = documentWith([
      {
        id: 'b_table',
        type: 'table',
        children: [
          {
            id: 'b_row_head',
            type: 'tableRow',
            children: [
              { id: 'b_h1', type: 'tableCell', attrs: { header: true }, langs: { en: slot('A') } },
              { id: 'b_h2', type: 'tableCell', attrs: { header: true }, langs: { en: slot('B') } },
            ],
          },
          {
            id: 'b_row_body',
            type: 'tableRow',
            children: [
              { id: 'b_body_1', type: 'tableCell', langs: { en: slot('Command') } },
              { id: 'b_body_2', type: 'tableCell', langs: { en: slot('') } },
            ],
          },
        ],
      },
    ]);
    const emptyPrepared = preparedFor(withEmptyCell, 'b_row_body');
    expect(validateUnitOutput(withEmptyCell, emptyPrepared, '| 命令 | 多余 |').reason).toBe(
      'table-empty-cell',
    );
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

  it('translates frontmatter as plain text without Markdown escaping', () => {
    const doc = documentWith([
      {
        id: 'b_fm',
        type: 'paragraph',
        attrs: { frontmatter: true },
        langs: { en: slot('---\nname: demo\n---') },
      },
    ]);
    const prepared = preparedFor(doc, 'b_fm');
    expect(prepared.request.source).toBe('---\nname: demo\n---');
    const validation = validateUnitOutput(doc, prepared, '---\n名称：演示\n---');
    expect(validation.ok).toBe(true);
    const applied = applyValidatedTranslation(doc, prepared, validation.value!);
    const leaf = applied.model.blocks[0] as LeafBlock;
    expect(inlineToPlainText(leaf.langs['zh-CN']?.content ?? [])).toBe('---\n名称：演示\n---');
  });

  it('keeps the blank lines after frontmatter in the translated slot', () => {
    const doc = documentWith([
      {
        id: 'b_fm',
        type: 'paragraph',
        attrs: { frontmatter: true },
        langs: { en: slot('---\nname: demo\n---\n\n') },
      },
    ]);
    const prepared = preparedFor(doc, 'b_fm');
    expect(prepared.request.source).toBe('---\nname: demo\n---\n\n');
    const validation = validateUnitOutput(doc, prepared, '---\n名称：演示\n---');
    expect(validation.ok).toBe(true);
    const applied = applyValidatedTranslation(doc, prepared, validation.value!);
    const leaf = applied.model.blocks[0] as LeafBlock;
    expect(inlineToPlainText(leaf.langs['zh-CN']?.content ?? [])).toBe(
      '---\n名称：演示\n---\n\n',
    );
  });

  it('keeps whitespace-only lines after frontmatter in the translated slot', () => {
    const doc = documentWith([
      {
        id: 'b_fm',
        type: 'paragraph',
        attrs: { frontmatter: true },
        langs: { en: slot('---\nname: demo\n---\n  \n') },
      },
    ]);
    const prepared = preparedFor(doc, 'b_fm');
    expect(prepared.request.source).toBe('---\nname: demo\n---\n  \n');
    const validation = validateUnitOutput(doc, prepared, '---\n名称：演示\n---');
    expect(validation.ok).toBe(true);
    const applied = applyValidatedTranslation(doc, prepared, validation.value!);
    const leaf = applied.model.blocks[0] as LeafBlock;
    expect(inlineToPlainText(leaf.langs['zh-CN']?.content ?? [])).toBe(
      '---\n名称：演示\n---\n  \n',
    );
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

  it('keeps block ids stable when a translation is written', () => {
    const doc = documentWith([
      paragraph('b_one', { en: slot('Hello') }),
      {
        id: 'b_table',
        type: 'table',
        children: [
          {
            id: 'b_row',
            type: 'tableRow',
            children: [{ id: 'b_cell', type: 'tableCell', langs: { en: slot('Cell') } }],
          },
        ],
      },
    ]);
    const prepared = preparedFor(doc);
    const validation = validateUnitOutput(doc, prepared, '你好');
    expect(validation.ok).toBe(true);
    const applied = applyValidatedTranslation(doc, prepared, validation.value!);
    expect(applied.model.blocks.map((block) => block.id)).toEqual(['b_one', 'b_table']);
    expect(applied.changedBlocks.map((block) => block.id)).toEqual(['b_one']);
    const firstBlock = applied.model.blocks[0];
    expect(firstBlock?.type === 'paragraph' && Object.keys(firstBlock.langs)).toEqual(['en', 'zh-CN']);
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

  it('writes only row cells and uses each cell source revision', () => {
    const doc = withTakenOverCell(rowTableDoc());
    const prepared = preparedFor(doc, 'b_row_body');
    const validation = validateUnitOutput(doc, prepared, '| 创建新文档。 | 运行它。 |');
    expect(validation.ok).toBe(true);
    const applied = applyValidatedTranslation(doc, prepared, validation.value!);
    expect(applied.changedBlocks.map((block) => block.id)).toEqual(['b_row_body']);

    const table = applied.model.blocks[0];
    if (table?.type !== 'table') {
      throw new Error('No table');
    }
    const header = table.children[0];
    if (!header || header.type !== 'tableRow') {
      throw new Error('No header row');
    }
    for (const cell of header.children) {
      if (cell.type === 'tableCell') {
        expect(cell.langs['zh-CN']).toBeUndefined();
      }
    }
    const body = table.children[1];
    if (!body || body.type !== 'tableRow') {
      throw new Error('No body row');
    }
    const [first, second] = body.children;
    expect(first).toMatchObject({
      type: 'tableCell',
      langs: { 'zh-CN': { origin: 'ai', revision: 1, derivedFrom: { lang: 'en', revision: 4 } } },
    });
    expect(second).toMatchObject({
      type: 'tableCell',
      langs: { 'zh-CN': { origin: 'user', revision: 1, derivedFrom: null } },
    });
  });

  it('overwrites a manual row cell only when forced', () => {
    const doc = withTakenOverCell(rowTableDoc());
    const prepared = preparedFor(doc, 'b_row_body', true);
    expect(prepared.force).toBe(true);
    const validation = validateUnitOutput(doc, prepared, '| 创建新文档。 | 运行它。 |');
    expect(validation.ok).toBe(true);
    const applied = applyValidatedTranslation(doc, prepared, validation.value!);
    const table = applied.model.blocks[0];
    if (table?.type !== 'table') {
      throw new Error('No table');
    }
    const body = table.children[1];
    if (!body || body.type !== 'tableRow') {
      throw new Error('No body row');
    }
    const second = body.children[1];
    expect(second).toMatchObject({
      type: 'tableCell',
      langs: { 'zh-CN': { origin: 'ai', revision: 2, derivedFrom: { lang: 'en', revision: 5 } } },
    });
  });

  it('source and target hashes match after preparation', () => {
    const doc = documentWith([paragraph('b_one', { en: slot('Hello') })]);
    const prepared = preparedFor(doc);
    expect(prepared.request.sourceHash).toBe(sha256('Hello'));
  });
});

describe('passthrough output', () => {
  it('copies a punctuation-only source into the target slot', () => {
    const doc = documentWith([paragraph('b_one', { en: slot('!!!') })]);
    const prepared = { ...preparedFor(doc), passthrough: true };
    const validation = sourceAsValidatedOutput(doc, prepared);
    expect(validation.ok).toBe(true);
    const applied = applyValidatedTranslation(doc, prepared, validation.value!);
    const leaf = applied.model.blocks[0] as LeafBlock;
    expect(leaf.langs['zh-CN']).toMatchObject({
      revision: 1,
      origin: 'ai',
      derivedFrom: { lang: 'en', revision: 1 },
    });
    expect(inlineToPlainText(leaf.langs['zh-CN']?.content ?? [])).toBe('!!!');
    expect(leaf.langs.en?.content).not.toBe(leaf.langs['zh-CN']?.content);
  });

  it('accepts a delimiter-shaped table row and keeps manual cells', () => {
    const doc = documentWith([
      {
        id: 'b_table',
        type: 'table',
        children: [
          {
            id: 'b_row_head',
            type: 'tableRow',
            children: [
              { id: 'b_h1', type: 'tableCell', attrs: { header: true }, langs: { en: slot('D') } },
              { id: 'b_h2', type: 'tableCell', attrs: { header: true }, langs: { en: slot('C') } },
            ],
          },
          {
            id: 'b_row_body',
            type: 'tableRow',
            children: [
              { id: 'b_body_1', type: 'tableCell', langs: { en: slot('---', { revision: 2 }) } },
              {
                id: 'b_body_2',
                type: 'tableCell',
                langs: {
                  en: slot('???', { revision: 3 }),
                  'zh-CN': slot('Mine', { revision: 1, origin: 'user' }),
                },
              },
            ],
          },
        ],
      },
    ]);
    const prepared = { ...preparedFor(doc, 'b_row_body'), passthrough: true };
    expect(prepared.request.source).toBe('| \\--- | ??? |');
    // An unescaped delimiter row would be rejected as provider output.
    expect(validateUnitOutput(doc, prepared, '| --- | ??? |').ok).toBe(false);
    const validation = sourceAsValidatedOutput(doc, prepared);
    expect(validation.ok).toBe(true);

    const applied = applyValidatedTranslation(doc, prepared, validation.value!);
    const table = applied.model.blocks[0];
    if (table?.type !== 'table' || table.children[1]?.type !== 'tableRow') {
      throw new Error('No table row');
    }
    const [first, second] = table.children[1].children;
    expect(first).toMatchObject({
      type: 'tableCell',
      langs: { 'zh-CN': { origin: 'ai', derivedFrom: { lang: 'en', revision: 2 } } },
    });
    expect(inlineToPlainText(first?.type === 'tableCell' ? first.langs['zh-CN']?.content ?? [] : [])).toBe('---');
    expect(second).toMatchObject({
      type: 'tableCell',
      langs: { 'zh-CN': { origin: 'user', revision: 1, derivedFrom: null } },
    });
  });

  it('accepts a fence-shaped image alt source', () => {
    const doc = documentWith([
      {
        id: 'b_img',
        type: 'image',
        attrs: { src: 'logo.png' },
        alt: { en: { text: '```', revision: 1, origin: 'import', derivedFrom: null } },
      },
    ]);
    const prepared = { ...preparedFor(doc, 'b_img'), passthrough: true };
    expect(validateUnitOutput(doc, prepared, '```').ok).toBe(false);
    const validation = sourceAsValidatedOutput(doc, prepared);
    expect(validation.ok).toBe(true);
    const applied = applyValidatedTranslation(doc, prepared, validation.value!);
    const image = applied.model.blocks[0];
    expect(image).toMatchObject({
      type: 'image',
      alt: { 'zh-CN': { text: '```', origin: 'ai', derivedFrom: { lang: 'en', revision: 1 } } },
    });
  });
});

describe('code block translation', () => {
  function codeDoc() {
    return documentWith([
      codeBlock(
        'b_code',
        { en: textSlot('// keep this comment\nconst value = 42;') },
        { language: 'ts' },
      ),
    ]);
  }

  it('builds a code-block unit from the source slot', () => {
    const doc = codeDoc();
    const prepared = preparedFor(doc, 'b_code');
    expect(prepared.unit.kind).toBe('code-block');
    expect(prepared.request.source).toBe('// keep this comment\nconst value = 42;');
    expect(prepared.sourceRevisions).toEqual([1]);
  });

  it('accepts a translation that only changes comments', () => {
    const doc = codeDoc();
    const prepared = preparedFor(doc, 'b_code');
    const validation = validateUnitOutput(doc, prepared, '// 保留这条注释\nconst value = 42;');
    expect(validation.ok).toBe(true);
    expect(validation.value).toEqual({
      kind: 'text',
      text: '// 保留这条注释\nconst value = 42;',
    });
  });

  it('rejects a translation that changes code', () => {
    const doc = codeDoc();
    const prepared = preparedFor(doc, 'b_code');
    expect(
      validateUnitOutput(doc, prepared, '// 保留这条注释\nconst value = 43;').reason,
    ).toBe('code-skeleton-mismatch');
  });

  it('strips a wrapping fence but keeps the body indentation', () => {
    const doc = documentWith([
      codeBlock('b_code', { en: textSlot('    // note\n    run();') }, { language: 'ts' }),
    ]);
    const prepared = preparedFor(doc, 'b_code');
    const validation = validateUnitOutput(doc, prepared, '```ts\n    // 注释\n    run();\n```');
    expect(validation.ok).toBe(true);
    expect(validation.value).toMatchObject({ text: '    // 注释\n    run();' });
  });

  it('writes the target slot and links the source revision', () => {
    const doc = codeDoc();
    const prepared = preparedFor(doc, 'b_code');
    const validation = validateUnitOutput(doc, prepared, '// 保留这条注释\nconst value = 42;');
    const applied = applyValidatedTranslation(doc, prepared, validation.value!);
    expect(applied.changedBlocks.map((block) => block.id)).toEqual(['b_code']);
    const block = applied.model.blocks[0];
    expect(block?.type === 'codeBlock' ? block.langs['zh-CN'] : undefined).toMatchObject({
      text: '// 保留这条注释\nconst value = 42;',
      revision: 1,
      origin: 'ai',
      derivedFrom: { lang: 'en', revision: 1 },
    });
  });

  it('leaves a manual target alone unless forced', () => {
    const doc = documentWith([
      codeBlock(
        'b_code',
        {
          en: textSlot('// note\nrun();'),
          'zh-CN': textSlot('// 手动\nrun();', { origin: 'user' }),
        },
        { language: 'ts' },
      ),
    ]);
    const prepared = preparedFor(doc, 'b_code');
    const validation = validateUnitOutput(doc, prepared, '// 自动\nrun();');
    const applied = applyValidatedTranslation(doc, prepared, validation.value!);
    expect(applied.changedBlocks).toEqual([]);
    const forced = applyValidatedTranslation(doc, preparedFor(doc, 'b_code', true), validation.value!);
    expect(forced.changedBlocks.map((block) => block.id)).toEqual(['b_code']);
  });
});
