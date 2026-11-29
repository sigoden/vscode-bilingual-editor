import { describe, expect, it } from 'vitest';
import { MockTranslator } from '../../src/translation/mock';
import { buildPreparedRequest, collectUnits, parseTableMarkdown, tableToMarkdown } from '../../src/translation/units';
import { documentWith, paragraph, slot } from '../factories';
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

describe('mock translator', () => {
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

  it('preserves table row and column counts', async () => {
    const translator = new MockTranslator();
    const source = '| A | B |\n| --- | --- |\n| 1 | 2 |';
    const result = await translator.translate(
      request({
        unit: { id: 'b_table', kind: 'table', blockIds: ['a', 'b', 'c', 'd'], blockType: 'table' },
        source,
      }),
      new AbortController().signal,
    );
    const parsed = parseTableMarkdown(result.target);
    expect(parsed?.rows).toHaveLength(2);
    expect(parsed?.columns).toBe(2);
  });

  it('injects deterministic failures', async () => {
    const translator = new MockTranslator({ failureRate: 1 });
    await expect(translator.translate(request(), new AbortController().signal)).rejects.toMatchObject({
      code: 'rate_limit',
    });
  });
});

describe('translation units', () => {
  it('groups table cells into one unit in row-major order', () => {
    const doc = documentWith([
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
    const units = collectUnits(doc);
    expect(units).toHaveLength(1);
    expect(units[0]).toMatchObject({ id: 'b_table', kind: 'table', blockIds: ['b_c1', 'b_c2'] });
    const table = doc.blocks[0];
    if (table?.type === 'table') {
      expect(tableToMarkdown(doc, table, 'en')).toContain('| A | B |');
    }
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
});
