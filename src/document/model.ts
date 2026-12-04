export type LangCode = string;

export interface BilingualDocument {
  version: 1;
  meta: DocumentMeta;
  blocks: BlockNode[];
}

export interface DocumentMeta {
  primaryLang: LangCode;
  secondaryLang: LangCode;
  createdAt: string;
  updatedAt: string;
  /** Path to the Markdown source, relative to its workspace folder when possible. */
  sourceMarkdownPath?: string;
  /** Line endings of the source Markdown; LF is assumed when omitted. */
  eol?: 'lf' | 'crlf';
}

export interface BaseNode {
  id: string;
  type: BlockType;
  attrs?: Record<string, unknown>;
}

export type BlockType =
  | 'heading'
  | 'paragraph'
  | 'blockquote'
  | 'bulletList'
  | 'orderedList'
  | 'listItem'
  | 'table'
  | 'tableRow'
  | 'tableCell'
  | 'codeBlock'
  | 'horizontalRule'
  | 'image'
  | 'raw';

export type BlockNode = LeafBlock | ContainerBlock | CodeBlock | HorizontalRuleBlock | ImageBlock | RawBlock;

export interface LeafBlock extends BaseNode {
  type: 'heading' | 'paragraph' | 'tableCell';
  langs: Partial<Record<LangCode, LangSlot>>;
}

export type SlotOrigin = 'user' | 'ai' | 'mirror' | 'import';

export interface LangSlot {
  content: InlineNode[];
  revision: number;
  origin: SlotOrigin;
  derivedFrom: { lang: LangCode; revision: number } | null;
}

export interface ContainerBlock extends BaseNode {
  type: 'blockquote' | 'bulletList' | 'orderedList' | 'listItem' | 'table' | 'tableRow';
  children: BlockNode[];
}

export interface CodeBlock extends BaseNode {
  type: 'codeBlock';
  attrs: { language?: string; [key: string]: unknown };
  langs: Partial<Record<LangCode, TextSlot>>;
}

export interface HorizontalRuleBlock extends BaseNode {
  type: 'horizontalRule';
}

export interface ImageBlock extends BaseNode {
  type: 'image';
  attrs: { src: string; width?: number; height?: number; [key: string]: unknown };
  alt: Partial<Record<LangCode, TextSlot>>;
  title?: Partial<Record<LangCode, TextSlot>>;
}

export interface RawBlock extends BaseNode {
  type: 'raw';
  attrs: { format: 'markdown' | 'html' | 'json'; source: string; [key: string]: unknown };
}

export interface TextSlot {
  text: string;
  revision: number;
  origin: SlotOrigin;
  derivedFrom: { lang: LangCode; revision: number } | null;
}

export type MarkType = 'bold' | 'italic' | 'strike' | 'code' | 'link';

export interface Mark {
  type: MarkType;
  attrs?: { href?: string; title?: string };
}

export type InlineNode =
  | { type: 'text'; text: string; marks?: Mark[] }
  | { type: 'hardBreak' }
  | { type: 'inlineImage'; attrs: { src: string; alt?: string; title?: string } };

export type BlockStatus =
  | 'synced'
  | 'outdated'
  | 'manual'
  | 'empty'
  | 'pending'
  | 'translating'
  | 'error';

export type TranslationErrorCode =
  | 'not_configured'
  | 'auth'
  | 'rate_limit'
  | 'timeout'
  | 'network'
  | 'invalid_output'
  | 'too_large'
  | 'cancelled'
  | 'unknown';

export const LEAF_TYPES = ['heading', 'paragraph', 'tableCell'] as const;
export const CONTAINER_TYPES = [
  'blockquote',
  'bulletList',
  'orderedList',
  'listItem',
  'table',
  'tableRow',
] as const;
export const KNOWN_BLOCK_TYPES = [
  ...LEAF_TYPES,
  ...CONTAINER_TYPES,
  'codeBlock',
  'horizontalRule',
  'image',
  'raw',
] as const;

export function isLeafBlock(node: BlockNode): node is LeafBlock {
  return node.type === 'heading' || node.type === 'paragraph' || node.type === 'tableCell';
}

export function isContainerBlock(node: BlockNode): node is ContainerBlock {
  return (CONTAINER_TYPES as readonly string[]).includes(node.type);
}

export function slotFor(
  leaf: LeafBlock,
  lang: LangCode,
): LangSlot | undefined {
  return leaf.langs[lang];
}

export function contentFor(leaf: LeafBlock, lang: LangCode): InlineNode[] {
  return leaf.langs[lang]?.content ?? [];
}

export function codeTextFor(code: CodeBlock, lang: LangCode): string {
  return code.langs[lang]?.text ?? '';
}

export function otherLang(
  doc: { meta: { primaryLang: LangCode; secondaryLang: LangCode } },
  lang: LangCode,
): LangCode {
  return lang === doc.meta.primaryLang ? doc.meta.secondaryLang : doc.meta.primaryLang;
}

export function emptySlot(origin: SlotOrigin = 'import'): LangSlot {
  return { content: [], revision: 1, origin, derivedFrom: null };
}

export function inlineToPlainText(nodes: InlineNode[]): string {
  let result = '';
  for (const node of nodes) {
    if (node.type === 'text') {
      result += node.text;
    } else if (node.type === 'hardBreak') {
      result += '\n';
    } else if (node.type === 'inlineImage') {
      result += node.attrs.alt ?? '';
    }
  }
  return result;
}

/** Inverse of inlineToPlainText: one line per hard break, CRLF normalized to LF. */
export function plainTextToInline(text: string): InlineNode[] {
  const normalized = text.replace(/\r\n/g, '\n');
  if (normalized.length === 0) {
    return [];
  }
  const lines = normalized.split('\n');
  const result: InlineNode[] = [];
  lines.forEach((line, index) => {
    if (index > 0) {
      result.push({ type: 'hardBreak' });
    }
    if (line.length > 0) {
      result.push({ type: 'text', text: line });
    }
  });
  return result;
}

export function textSlot(text: string, origin: SlotOrigin = 'import'): TextSlot {
  return { text, revision: 1, origin, derivedFrom: null };
}
