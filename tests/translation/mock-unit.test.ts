import { describe, expect, it } from 'vitest';
import { MockTranslator } from '../../src/translation/mock';
import {
  buildPreparedRequest,
  collectUnits,
  isPassthroughSource,
  parseTableRowMarkdown,
  unitSourceText,
} from '../../src/translation/units';
import { inlineToPlainText } from '../../src/document/model';
import { buildMessages, SYSTEM_PROMPT } from '../../src/translation/prompt';
import { validateUnitOutput } from '../../src/translation/guard';
import { documentWith, codeBlock, paragraph, slot, textSlot } from '../factories';
import type { BilingualDocument } from '../../src/document/model';
import type { TranslationRequest } from '../../src/translation/translator';

function request(overrides: Partial<TranslationRequest> = {}): TranslationRequest {
  return {
    unit: { id: 'b_one', kind: 'leaf', blockIds: ['b_one'], blockType: 'paragraph' },
    sourceLang: 'en',
    targetLang: 'zh-CN',
    source: 'Hello **world**',
    sourceRevision: 1,
    sourceHash: 'hash',
    context: { title: 'T', before: [], after: [] },
    ...overrides,
  };
}

function tableDoc(): BilingualDocument {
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

describe('mock translator', () => {
  it('translates only code comments and passes the skeleton check', async () => {
    const doc = documentWith([
      codeBlock(
        'b_code',
        { en: textSlot('// note\nconst value = 42;') },
        { language: 'ts' },
      ),
    ]);
    const prepared = buildPreparedRequest(doc, 'b_code', 'en', 'zh-CN', 0);
    expect(prepared).not.toBeNull();
    if (!prepared) {
      return;
    }
    expect(prepared.unit.kind).toBe('code-block');
    const translator = new MockTranslator();
    const result = await translator.translate(prepared.request, new AbortController().signal);
    expect(result.target).toContain('«note»');
    expect(result.target).toContain('const value = 42;');
    expect(validateUnitOutput(doc, prepared, result.target).ok).toBe(true);
  });

  it('is deterministic and preserves inline structure', async () => {
    const translator = new MockTranslator();
    const result = await translator.translate(
      request({ source: 'Read [the docs](https://example.com) and use `npm test`.' }),
      new AbortController().signal,
    );
    expect(result.target.startsWith('[zh-CN]')).toBe(true);
    expect(result.target).toContain('«Read ');
    expect(result.target).toContain('(https://example.com)');
    expect(result.target).toContain('`npm test`');
    const second = await translator.translate(
      request({ source: 'Read [the docs](https://example.com) and use `npm test`.' }),
      new AbortController().signal,
    );
    expect(second.target).toBe(result.target);
  });

  it('translates one table row without a header or delimiter row', async () => {
    const translator = new MockTranslator();
    const result = await translator.translate(
      request({
        unit: {
          id: 'b_row_body',
          kind: 'table-row',
          blockIds: ['b_body_1', 'b_body_2'],
          blockType: 'tableRow',
        },
        source: '| Create a new document. | Run it. |',
      }),
      new AbortController().signal,
    );
    expect(result.target.split('\n')).toHaveLength(1);
    expect(result.target.startsWith('| ')).toBe(true);
    expect(result.target.endsWith(' |')).toBe(true);
    expect(result.target).not.toContain('---');
    const parsed = parseTableRowMarkdown(result.target);
    expect(parsed?.columns).toBe(2);
    expect(parsed?.cells).toHaveLength(2);
  });

});

describe('translation units', () => {
  it('emits one unit per table row with header metadata and row-only source', () => {
    const doc = tableDoc();
    const units = collectUnits(doc);
    expect(units).toHaveLength(2);
    expect(units[0]).toMatchObject({
      id: 'b_row_head',
      kind: 'table-row',
      blockIds: ['b_head_1', 'b_head_2'],
      blockType: 'tableRow',
      table: { rowIndex: 0, isHeader: true, headerBlockIds: ['b_head_1', 'b_head_2'] },
    });
    expect(units[1]).toMatchObject({
      id: 'b_row_body',
      kind: 'table-row',
      blockIds: ['b_body_1', 'b_body_2'],
      blockType: 'tableRow',
      table: { rowIndex: 1, isHeader: false, headerBlockIds: ['b_head_1', 'b_head_2'] },
    });
    expect(unitSourceText(doc, units[1]!, 'en')).toBe('| Create a new document. | Run it. |');

    const prepared = buildPreparedRequest(doc, 'b_row_body', 'en', 'zh-CN', 0);
    expect(prepared?.request.source).toBe('| Create a new document. | Run it. |');
    expect(prepared?.sourceRevisions).toEqual([4, 5]);
    expect(prepared?.targetRevisions).toEqual([0, 0]);
    expect(prepared?.request.context.table).toMatchObject({
      header: '| Description | Command |',
      rowIndex: 1,
      isHeader: false,
      columns: 2,
    });
  });

  it('passes the table header as read-only context but omits it for a header unit', () => {
    const doc = tableDoc();
    const body = buildPreparedRequest(doc, 'b_row_body', 'en', 'zh-CN', 0);
    const header = buildPreparedRequest(doc, 'b_row_head', 'en', 'zh-CN', 0);
    if (!body || !header) {
      throw new Error('No prepared request');
    }
    const bodyMessage = buildMessages(body.request)[1]!.content;
    expect(SYSTEM_PROMPT).toContain('Never repeat or translate it in the output');
    expect(bodyMessage).toContain('<context label="table-header">\n| Description | Command |\n</context>');
    expect(bodyMessage).toContain('<source>\n| Create a new document. | Run it. |\n</source>');
    const headerMessage = buildMessages(header.request)[1]!.content;
    expect(headerMessage).not.toContain('<context label="table-header">');
  });

  it('parses escaped pipes inside a cell and rejects delimiter or multi-line rows', () => {
    const parsed = parseTableRowMarkdown('| a \\| b | c |');
    expect(parsed?.columns).toBe(2);
    expect(inlineToPlainText(parsed?.cells[0] ?? [])).toBe('a | b');
    expect(parseTableRowMarkdown('| --- | --- |')).toBeNull();
    expect(parseTableRowMarkdown('| one |\n| two |')).toBeNull();
  });

  it('keeps escaped pipes inside inline code unescaped', () => {
    const parsed = parseTableRowMarkdown('| `a\\|b` | c |');
    expect(parsed?.columns).toBe(2);
    expect(parsed?.cells[0]).toContainEqual({ type: 'text', text: 'a|b', marks: [{ type: 'code' }] });
    expect(inlineToPlainText(parsed?.cells[0] ?? [])).toBe('a|b');
  });

  it('builds prepared requests with revisions and context', () => {
    const doc = documentWith([
      paragraph('b_one', { en: slot('First') }),
      paragraph('b_two', { en: slot('Second') }),
      paragraph('b_three', { en: slot('Third') }),
    ]);
    const prepared = buildPreparedRequest(doc, 'b_two', 'en', 'zh-CN', 1);
    expect(prepared?.request.source).toBe('Second');
    expect(prepared?.sourceRevisions).toEqual([1]);
    expect(prepared?.targetRevisions).toEqual([0]);
    expect(prepared?.request.context.before).toEqual(['First']);
    expect(prepared?.request.context.after).toEqual(['Third']);
  });

  it('detects sources made only of non-alphanumeric ASCII characters', () => {
    for (const source of ['!!!', '...', '| ! | ? |', '!  !', '***', '---', '```', '[', '  ! ?  ']) {
      expect(isPassthroughSource(source)).toBe(true);
    }
    for (const source of ['abc!', '123', '你好', '!a!', 'é', '!é!', '', '   ']) {
      expect(isPassthroughSource(source)).toBe(false);
    }
  });

  it('keeps a punctuation-only leaf source unchanged in prepared requests', () => {
    const doc = documentWith([paragraph('b_one', { en: slot('!!!') })]);
    const prepared = buildPreparedRequest(doc, 'b_one', 'en', 'zh-CN', 0);
    expect(prepared?.request.source).toBe('!!!');
    expect(isPassthroughSource(prepared?.request.source ?? '')).toBe(true);
  });
});
