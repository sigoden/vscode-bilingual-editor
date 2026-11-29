import type {
  BilingualDocument,
  BlockNode,
  InlineNode,
  LangSlot,
  LeafBlock,
  SlotOrigin,
} from '../src/document/model';

export function text(value: string): InlineNode[] {
  return value.length > 0 ? [{ type: 'text', text: value }] : [];
}

export function slot(
  value: string,
  options: { revision?: number; origin?: SlotOrigin; derivedFrom?: LangSlot['derivedFrom'] } = {},
): LangSlot {
  return {
    content: text(value),
    revision: options.revision ?? 1,
    origin: options.origin ?? 'import',
    derivedFrom: options.derivedFrom ?? null,
  };
}

export function paragraph(id: string, langs: LeafBlock['langs']): LeafBlock {
  return { id, type: 'paragraph', langs };
}

export function heading(id: string, level: number, langs: LeafBlock['langs']): LeafBlock {
  return { id, type: 'heading', attrs: { level }, langs };
}

export function documentWith(blocks: BlockNode[], primaryLang = 'en', secondaryLang = 'zh-CN'): BilingualDocument {
  return {
    version: 1,
    meta: {
      title: 'Test',
      primaryLang,
      secondaryLang,
      createdAt: '2026-01-01T00:00:00.000Z',
      updatedAt: '2026-01-01T00:00:00.000Z',
    },
    blocks,
  };
}
