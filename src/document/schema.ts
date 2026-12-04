import { z } from 'zod';
import type { BlockNode, BilingualDocument, InlineNode } from './model';
import { KNOWN_BLOCK_TYPES } from './model';

const LangCodeSchema = z.string().min(1);

export const MarkSchema = z.object({
  type: z.enum(['bold', 'italic', 'strike', 'code', 'link']),
  attrs: z
    .object({
      href: z.string().optional(),
      title: z.string().optional(),
    })
    .optional(),
});

export const InlineNodeSchema: z.ZodType<InlineNode> = z.lazy(() =>
  z.union([
    z.object({
      type: z.literal('text'),
      text: z.string(),
      marks: z.array(MarkSchema).optional(),
    }),
    z.object({ type: z.literal('hardBreak') }),
    z.object({
      type: z.literal('inlineImage'),
      attrs: z.object({
        src: z.string(),
        alt: z.string().optional(),
        title: z.string().optional(),
      }),
    }),
  ]),
);

export const LangSlotSchema = z.object({
  content: z.array(InlineNodeSchema),
  revision: z.number().int().nonnegative(),
  origin: z.enum(['user', 'ai', 'mirror', 'import']),
  derivedFrom: z
    .object({ lang: LangCodeSchema, revision: z.number().int().nonnegative() })
    .nullable(),
});

export const TextSlotSchema = z.object({
  text: z.string(),
  revision: z.number().int().nonnegative(),
  origin: z.enum(['user', 'ai', 'mirror', 'import']),
  derivedFrom: z
    .object({ lang: LangCodeSchema, revision: z.number().int().nonnegative() })
    .nullable(),
});

const BaseSchema = z.object({
  id: z.string().min(1),
  attrs: z.record(z.unknown()).optional(),
});

export const LeafBlockSchema = BaseSchema.extend({
  type: z.enum(['heading', 'paragraph', 'tableCell']),
  langs: z.record(LangSlotSchema),
});

export const ContainerBlockSchema: z.ZodType<any> = z.lazy(() =>
  BaseSchema.extend({
    type: z.enum(['blockquote', 'bulletList', 'orderedList', 'listItem', 'table', 'tableRow']),
    children: z.array(BlockNodeSchema),
  }),
);

export const CodeBlockSchema = BaseSchema.extend({
  type: z.literal('codeBlock'),
  attrs: z.object({ language: z.string().optional() }).catchall(z.unknown()),
  langs: z.record(TextSlotSchema),
});

export const HorizontalRuleBlockSchema = BaseSchema.extend({
  type: z.literal('horizontalRule'),
});

export const ImageBlockSchema = BaseSchema.extend({
  type: z.literal('image'),
  attrs: z
    .object({
      src: z.string(),
      width: z.number().optional(),
      height: z.number().optional(),
    })
    .catchall(z.unknown()),
  alt: z.record(TextSlotSchema),
  title: z.record(TextSlotSchema).optional(),
});

export const RawBlockSchema = BaseSchema.extend({
  type: z.literal('raw'),
  attrs: z
    .object({
      format: z.enum(['markdown', 'html', 'json']),
      source: z.string(),
    })
    .catchall(z.unknown()),
});

export const BlockNodeSchema: z.ZodType<BlockNode> = z.lazy(() =>
  z.union([
    LeafBlockSchema,
    ContainerBlockSchema,
    CodeBlockSchema,
    HorizontalRuleBlockSchema,
    ImageBlockSchema,
    RawBlockSchema,
  ]),
) as z.ZodType<BlockNode>;

export const DocumentMetaSchema = z.object({
  primaryLang: LangCodeSchema,
  secondaryLang: LangCodeSchema,
  sourceMarkdownPath: z.string().optional(),
  eol: z.enum(['lf', 'crlf']).optional(),
  leadingWhitespace: z.string().optional(),
  eofWhitespace: z.string().optional(),
  createdAt: z.string(),
  updatedAt: z.string(),
});

export const BilingualDocumentSchema: z.ZodType<BilingualDocument> = z.object({
  version: z.literal(1),
  meta: DocumentMetaSchema,
  blocks: z.array(BlockNodeSchema),
});

const KNOWN_TYPES = new Set<string>(KNOWN_BLOCK_TYPES);

/**
 * Converts unknown block types into read-only raw blocks so a newer document
 * survives a round trip through an older extension.
 */
export function normalizeUnknownBlocks(rawBlocks: unknown): unknown {
  if (!Array.isArray(rawBlocks)) {
    return rawBlocks;
  }
  return rawBlocks.map((node) => {
    if (!node || typeof node !== 'object') {
      return node;
    }
    const record = node as Record<string, unknown>;
    const type = record.type;
    if (typeof type !== 'string' || !KNOWN_TYPES.has(type)) {
      const id =
        typeof record.id === 'string' && record.id.length > 0
          ? record.id
          : `b_unknown_${Math.random().toString(36).slice(2, 10)}`;
      return {
        id,
        type: 'raw',
        attrs: {
          format: 'json',
          source: JSON.stringify(record, null, 2),
          originalType: type,
        },
      };
    }
    if (type === 'codeBlock' && (record.attrs === undefined || record.attrs === null)) {
      record.attrs = {};
    }
    if (Array.isArray(record.children)) {
      record.children = normalizeUnknownBlocks(record.children);
    }
    return record;
  });
}

export function parseDocument(raw: unknown): BilingualDocument {
  return BilingualDocumentSchema.parse(raw);
}

export function safeParseDocument(
  raw: unknown,
): { success: true; data: BilingualDocument } | { success: false; error: string } {
  const result = BilingualDocumentSchema.safeParse(raw);
  if (result.success) {
    return { success: true, data: result.data };
  }
  const first = result.error.issues[0];
  return {
    success: false,
    error: first ? `${first.path.join('.') || '<root>'}: ${first.message}` : result.error.message,
  };
}
