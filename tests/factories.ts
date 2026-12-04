import type {
  BilingualDocument,
  BlockNode,
  CodeBlock,
  InlineNode,
  LangSlot,
  LeafBlock,
  SlotOrigin,
  TextSlot,
} from '../src/document/model';

export function text(value: string): InlineNode[] {
  return value.length > 0 ? [{ type: 'text', text: value }] : [];
}

/** Defaults model a freshly imported source slot; target-side fixtures should pass an explicit origin. */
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

/** Defaults model a freshly imported source slot; target-side fixtures should pass an explicit origin. */
export function textSlot(
  value: string,
  options: { revision?: number; origin?: SlotOrigin; derivedFrom?: TextSlot['derivedFrom'] } = {},
): TextSlot {
  return {
    text: value,
    revision: options.revision ?? 1,
    origin: options.origin ?? 'import',
    derivedFrom: options.derivedFrom ?? null,
  };
}

export function codeBlock(
  id: string,
  langs: CodeBlock['langs'],
  attrs: CodeBlock['attrs'] = {},
): CodeBlock {
  return { id, type: 'codeBlock', attrs, langs };
}

export function heading(id: string, level: number, langs: LeafBlock['langs']): LeafBlock {
  return { id, type: 'heading', attrs: { level }, langs };
}

export function documentWith(blocks: BlockNode[], primaryLang = 'en', secondaryLang = 'zh-CN'): BilingualDocument {
  return {
    version: 1,
    meta: {
      primaryLang,
      secondaryLang,
      createdAt: '2026-01-01T00:00:00.000Z',
      updatedAt: '2026-01-01T00:00:00.000Z',
    },
    blocks,
  };
}
