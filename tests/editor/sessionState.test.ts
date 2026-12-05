import { describe, expect, it } from 'vitest';
import { checkInvariants } from '../../src/document/invariants';
import { serializeDocument } from '../../src/document/serialize';
import { restoreSnapshot, revisionAfterBatch } from '../../src/editor/sessionState';
import { swapDocumentLanguages } from '../../src/document/swap';
import { documentWith, paragraph, slot } from '../factories';

describe('session state', () => {
  it('restores ids, slot revisions and derivation links from a history snapshot', () => {
    const original = documentWith([
      paragraph('b_first', {
        en: slot('Source', { revision: 3 }),
        'zh-CN': slot('译文', { revision: 5, origin: 'ai', derivedFrom: { lang: 'en', revision: 3 } }),
      }),
      paragraph('b_second', {
        en: slot('Another source', { revision: 2 }),
        'zh-CN': slot('另一段', { revision: 2, origin: 'user' }),
      }),
    ]);
    const snapshot = serializeDocument(original);

    const restored = restoreSnapshot(snapshot, 9);

    expect(checkInvariants(restored.model)).toEqual([]);
    expect(restored.docRevision).toBe(10);
    expect(restored.model.blocks.map((block) => block.id)).toEqual(['b_first', 'b_second']);
    const first = restored.model.blocks[0];
    const second = restored.model.blocks[1];
    expect(first?.type === 'paragraph' && first.langs.en?.revision).toBe(3);
    expect(first?.type === 'paragraph' && first.langs['zh-CN']).toEqual(
      slot('译文', { revision: 5, origin: 'ai', derivedFrom: { lang: 'en', revision: 3 } }),
    );
    expect(second?.type === 'paragraph' && second.langs['zh-CN']?.origin).toBe('user');
  });

  it('restores the language roles from the snapshot recorded before a swap', () => {
    const original = documentWith([
      paragraph('b_one', {
        en: slot('Source', { revision: 3 }),
        'zh-CN': slot('译文', { revision: 5, origin: 'ai', derivedFrom: { lang: 'en', revision: 3 } }),
      }),
    ]);
    const snapshot = serializeDocument(original);
    const swapped = swapDocumentLanguages(original, '2026-02-02T00:00:00.000Z');
    expect(swapped.meta.primaryLang).toBe('zh-CN');

    const restored = restoreSnapshot(snapshot, 5);

    expect(restored.docRevision).toBe(6);
    expect(restored.model.meta.primaryLang).toBe('en');
    expect(restored.model.meta.secondaryLang).toBe('zh-CN');
    expect(restored.model.blocks).toEqual(original.blocks);
    expect(checkInvariants(restored.model)).toEqual([]);
  });

  it('rejects a snapshot that would violate the document invariants', () => {
    expect(() =>
      restoreSnapshot(
        JSON.stringify({
          version: 1,
          meta: { primaryLang: 'en', secondaryLang: 'en', createdAt: 'x', updatedAt: 'x' },
          blocks: [],
        }),
        2,
      ),
    ).toThrow();
  });

  it('increments the document revision once for any accepted batch size', () => {
    expect(revisionAfterBatch(4, 0)).toBe(4);
    expect(revisionAfterBatch(4, 1)).toBe(5);
    expect(revisionAfterBatch(4, 7)).toBe(5);
  });
});
