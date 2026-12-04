import { describe, expect, it } from 'vitest';
import type { BlockNode, CodeBlock, ImageBlock, LeafBlock } from '../../src/document/model';
import { unitHasWritableCell } from '../../src/document/units';
import { codeBlock, documentWith, slot, textSlot } from '../factories';

describe('unitHasWritableCell', () => {
  it('accepts empty and derived leaf targets', () => {
    const blocks = documentWith([
      { id: 'b_empty', type: 'paragraph', langs: { en: slot('Hello') } },
      {
        id: 'b_derived',
        type: 'paragraph',
        langs: {
          en: slot('World'),
          'zh-CN': slot('世界', { origin: 'ai', derivedFrom: { lang: 'en', revision: 1 } }),
        },
      },
    ]).blocks;
    expect(unitHasWritableCell(blocks, 'b_empty', 'zh-CN')).toBe(true);
    expect(unitHasWritableCell(blocks, 'b_derived', 'zh-CN')).toBe(true);
  });

  it('rejects manual and imported leaf targets', () => {
    const blocks = documentWith([
      {
        id: 'b_manual',
        type: 'paragraph',
        langs: { en: slot('Hello'), 'zh-CN': slot('你好', { origin: 'user' }) },
      },
      {
        id: 'b_import',
        type: 'paragraph',
        langs: { en: slot('Hello'), 'zh-CN': slot('你好', { origin: 'import' }) },
      },
    ]).blocks;
    expect(unitHasWritableCell(blocks, 'b_manual', 'zh-CN')).toBe(false);
    expect(unitHasWritableCell(blocks, 'b_import', 'zh-CN')).toBe(false);
  });

  it('applies the same rule to code blocks and image alt text', () => {
    const code: CodeBlock = codeBlock('b_code', {
      en: textSlot('// comment'),
      'zh-CN': textSlot('// 注释', { origin: 'user' }),
    });
    const image: ImageBlock = {
      id: 'b_image',
      type: 'image',
      attrs: { src: 'x.png' },
      alt: {
        en: textSlot('alt'),
        'zh-CN': textSlot('替代', { origin: 'ai', derivedFrom: { lang: 'en', revision: 1 } }),
      },
    };
    const blocks = documentWith([code, image]).blocks;
    expect(unitHasWritableCell(blocks, 'b_code', 'zh-CN')).toBe(false);
    expect(unitHasWritableCell(blocks, 'b_image', 'zh-CN')).toBe(true);
  });

  it('checks each cell of a table row independently', () => {
    const manualCell: LeafBlock = {
      id: 'c_manual',
      type: 'tableCell',
      langs: { en: slot('A'), 'zh-CN': slot('甲', { origin: 'user' }) },
    };
    const derivedCell: LeafBlock = {
      id: 'c_derived',
      type: 'tableCell',
      langs: {
        en: slot('B'),
        'zh-CN': slot('乙', { origin: 'ai', derivedFrom: { lang: 'en', revision: 1 } }),
      },
    };
    const table: BlockNode = {
      id: 'b_table',
      type: 'table',
      children: [{ id: 'b_row', type: 'tableRow', children: [manualCell, derivedCell] }],
    };
    const blocks = [table];
    expect(unitHasWritableCell(blocks, 'b_row', 'zh-CN')).toBe(true);

    const allManual: BlockNode = {
      ...table,
      children: [{ id: 'b_row', type: 'tableRow', children: [manualCell, { ...derivedCell, langs: { en: slot('B'), 'zh-CN': slot('乙', { origin: 'user' }) } }] }],
    };
    expect(unitHasWritableCell([allManual], 'b_row', 'zh-CN')).toBe(false);
  });

  it('returns false for an unknown unit', () => {
    expect(unitHasWritableCell([], 'missing', 'zh-CN')).toBe(false);
  });
});
