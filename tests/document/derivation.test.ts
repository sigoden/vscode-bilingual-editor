import { describe, expect, it } from 'vitest';
import { promoteSourceSide } from '../../src/document/derivation';
import { canAutoTranslate } from '../../src/document/patch';
import { deriveStatus } from '../../src/document/status';
import type { BlockNode, LeafBlock } from '../../src/document/model';
import { documentWith, paragraph, slot } from '../factories';

function swapped() {
  return documentWith(
    [
      paragraph('b_one', {
        en: slot('Hello', { origin: 'user' }),
        'zh-CN': slot('你好', { origin: 'user' }),
      }),
    ],
    'zh-CN',
    'en',
  );
}

describe('promoteSourceSide', () => {
  it('links a non-empty target to the new source and clears the source link', () => {
    const doc = swapped();
    const leaf = doc.blocks[0] as LeafBlock;
    leaf.langs['zh-CN']!.derivedFrom = { lang: 'en', revision: 1 };

    promoteSourceSide(doc, 'zh-CN', 'en');

    expect(leaf.langs['zh-CN']?.derivedFrom).toBeNull();
    expect(leaf.langs.en?.derivedFrom).toEqual({ lang: 'zh-CN', revision: 1 });
    expect(leaf.langs.en?.origin).toBe('user');
    expect(leaf.langs.en?.revision).toBe(1);
    expect(leaf.langs.en?.content).toEqual([{ type: 'text', text: 'Hello' }]);
  });

  it('turns a manual pair into a synced pair so the source can refresh the target', () => {
    const doc = swapped();
    const leaf = doc.blocks[0] as LeafBlock;
    expect(deriveStatus(leaf, 'zh-CN', 'en')).toBe('manual');
    expect(canAutoTranslate(leaf, 'en')).toBe(false);

    promoteSourceSide(doc, 'zh-CN', 'en');

    expect(deriveStatus(leaf, 'zh-CN', 'en')).toBe('synced');
    expect(canAutoTranslate(leaf, 'en')).toBe(true);
  });

  it('does not link when the new source is empty', () => {
    const doc = documentWith([
      paragraph('b_one', {
        en: slot('Hello', { origin: 'user' }),
        'zh-CN': slot(''),
      }),
    ]);
    promoteSourceSide(doc, 'zh-CN', 'en');
    expect((doc.blocks[0] as LeafBlock).langs.en?.derivedFrom).toBeNull();
  });

  it('does not link an empty target', () => {
    const doc = documentWith([
      paragraph('b_one', {
        en: slot(''),
        'zh-CN': slot('你好', { origin: 'user' }),
      }),
    ]);
    promoteSourceSide(doc, 'zh-CN', 'en');
    expect((doc.blocks[0] as LeafBlock).langs.en?.derivedFrom).toBeNull();
  });

  it('does not link when the new source slot is missing', () => {
    const doc = documentWith([
      paragraph('b_one', {
        en: slot('Hello', { origin: 'user' }),
      }),
    ]);
    promoteSourceSide(doc, 'zh-CN', 'en');
    expect((doc.blocks[0] as LeafBlock).langs.en?.derivedFrom).toBeNull();
  });

  it('covers table cells', () => {
    const cell: LeafBlock = {
      id: 'b_cell',
      type: 'tableCell',
      attrs: { header: true },
      langs: {
        en: slot('Cell', { origin: 'user' }),
        'zh-CN': slot('单元格', { origin: 'user', revision: 3 }),
      },
    };
    const blocks: BlockNode[] = [
      {
        id: 'b_table',
        type: 'table',
        children: [{ id: 'b_row', type: 'tableRow', children: [cell] }],
      },
    ];
    const doc = documentWith(blocks, 'zh-CN', 'en');
    promoteSourceSide(doc, 'zh-CN', 'en');
    expect(cell.langs.en?.derivedFrom).toEqual({ lang: 'zh-CN', revision: 3 });
  });

  it('covers image alt text', () => {
    const doc = documentWith(
      [
        {
          id: 'b_image',
          type: 'image',
          attrs: { src: 'pixel.png' },
          alt: {
            en: { text: 'Pixel', revision: 2, origin: 'user', derivedFrom: null },
            'zh-CN': { text: '像素', revision: 5, origin: 'user', derivedFrom: null },
          },
        },
      ],
      'zh-CN',
      'en',
    );
    promoteSourceSide(doc, 'zh-CN', 'en');
    const image = doc.blocks[0];
    if (image?.type !== 'image') {
      throw new Error('expected an image block');
    }
    expect(image.alt['zh-CN']?.derivedFrom).toBeNull();
    expect(image.alt.en?.derivedFrom).toEqual({ lang: 'zh-CN', revision: 5 });
  });

  it('ignores identical source and target languages', () => {
    const doc = swapped();
    const leaf = doc.blocks[0] as LeafBlock;
    promoteSourceSide(doc, 'zh-CN', 'zh-CN');
    expect(leaf.langs.en?.derivedFrom).toBeNull();
    expect(leaf.langs['zh-CN']?.derivedFrom).toBeNull();
  });
});
