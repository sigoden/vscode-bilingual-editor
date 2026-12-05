import { describe, expect, it } from 'vitest';
import { checkInvariants } from '../../src/document/invariants';
import { serializeDocument } from '../../src/document/serialize';
import { swapDocumentLanguages } from '../../src/document/swap';
import { codeBlock, documentWith, paragraph, slot, textSlot } from '../factories';

const NOW = '2026-02-02T00:00:00.000Z';

function sourceDocument() {
  return documentWith([
    paragraph('b_one', {
      en: slot('Hello', { revision: 3, origin: 'import' }),
      'zh-CN': slot('你好', { revision: 4, origin: 'ai', derivedFrom: { lang: 'en', revision: 3 } }),
    }),
    codeBlock(
      'b_code',
      {
        en: textSlot('const value = 1;', { revision: 2, origin: 'import' }),
        'zh-CN': textSlot('const value = 1;', {
          revision: 2,
          origin: 'ai',
          derivedFrom: { lang: 'en', revision: 2 },
        }),
      },
      { language: 'ts' },
    ),
  ]);
}

describe('swapDocumentLanguages', () => {
  it('exchanges the two language roles without mutating the input', () => {
    const doc = sourceDocument();
    const next = swapDocumentLanguages(doc, NOW);

    expect(next.meta.primaryLang).toBe('zh-CN');
    expect(next.meta.secondaryLang).toBe('en');
    expect(next.meta.updatedAt).toBe(NOW);
    expect(doc.meta.primaryLang).toBe('en');
    expect(doc.meta.secondaryLang).toBe('zh-CN');
  });

  it('leaves blocks, revisions, origins and derivation links untouched', () => {
    const doc = sourceDocument();
    const next = swapDocumentLanguages(doc, NOW);

    expect(next.blocks).toEqual(doc.blocks);
    const before = doc.blocks[0];
    const after = next.blocks[0];
    expect(before?.type).toBe('paragraph');
    expect(after?.type).toBe('paragraph');
    if (before?.type !== 'paragraph' || after?.type !== 'paragraph') {
      return;
    }
    expect(after.langs.en).toEqual(before.langs.en);
    expect(after.langs['zh-CN']).toEqual(before.langs['zh-CN']);
    expect(after.langs['zh-CN']?.derivedFrom).toEqual({ lang: 'en', revision: 3 });
  });

  it('changes only the language fields and updatedAt in serialized form', () => {
    const doc = sourceDocument();
    const before = JSON.parse(serializeDocument(doc)) as Record<string, unknown>;
    const after = JSON.parse(serializeDocument(swapDocumentLanguages(doc, NOW))) as Record<string, unknown>;

    expect(after.blocks).toEqual(before.blocks);
    expect(after.version).toBe(1);
    expect(after.meta).toEqual({
      ...(before.meta as Record<string, unknown>),
      primaryLang: 'zh-CN',
      secondaryLang: 'en',
      updatedAt: NOW,
    });
  });

  it('returns to the original pairing after two swaps except for updatedAt', () => {
    const doc = sourceDocument();
    const first = swapDocumentLanguages(doc, NOW);
    const second = swapDocumentLanguages(first, '2026-02-03T00:00:00.000Z');

    expect(second.meta.primaryLang).toBe(doc.meta.primaryLang);
    expect(second.meta.secondaryLang).toBe(doc.meta.secondaryLang);
    expect(second.blocks).toEqual(doc.blocks);
    expect(serializeDocument({ ...second, meta: { ...second.meta, updatedAt: doc.meta.updatedAt } })).toBe(
      serializeDocument(doc),
    );
  });

  it('keeps the document valid after a swap', () => {
    const next = swapDocumentLanguages(sourceDocument(), NOW);

    expect(checkInvariants(next)).toEqual([]);
  });

  it('rejects equal language roles', () => {
    const doc = sourceDocument();
    doc.meta.secondaryLang = doc.meta.primaryLang;

    expect(() => swapDocumentLanguages(doc, NOW)).toThrow(/must differ/);
  });
});
