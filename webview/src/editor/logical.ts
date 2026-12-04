import type {
  BlockNode,
  BlockType,
  BilingualDocument,
  InlineNode,
  LangCode,
  Mark,
  MarkType,
} from '../../../src/document/model';
import { codeTextFor } from '../../../src/document/model';
import type { PMDocument, PMNode } from './schema';

const MARK_ORDER: Record<string, number> = {
  bold: 0,
  italic: 1,
  strike: 2,
  code: 3,
  link: 4,
};

function canonicalMarks(marks: Mark[] | undefined): Mark[] | undefined {
  if (!marks || marks.length === 0) {
    return undefined;
  }
  return [...marks].sort((a, b) => (MARK_ORDER[a.type] ?? 9) - (MARK_ORDER[b.type] ?? 9));
}

function canonicalInline(nodes: InlineNode[]): InlineNode[] {
  return nodes.map((node) => {
    if (node.type !== 'text') {
      return node;
    }
    const marks = canonicalMarks(node.marks);
    return marks ? { ...node, marks } : { type: 'text', text: node.text };
  });
}

export interface LogicalNode {
  id: string;
  type: BlockType;
  attrs: Record<string, unknown>;
  children?: LogicalNode[];
  content?: InlineNode[];
  text?: string;
  altText?: string;
  titleText?: string;
  src?: string;
  width?: number;
  height?: number;
  format?: string;
  source?: string;
}

export function createLogicalContent(nodes: InlineNode[]): PMNode[] {
  return nodes.map((node) => {
    if (node.type === 'hardBreak') {
      return { type: 'hardBreak' };
    }
    if (node.type === 'inlineImage') {
      return {
        type: 'inlineImage',
        attrs: {
          src: node.attrs.src,
          alt: node.attrs.alt ?? null,
          title: node.attrs.title ?? null,
        },
      };
    }
    const result: PMNode = { type: 'text', text: node.text };
    if (node.marks && node.marks.length > 0) {
      result.marks = node.marks.map((mark) => ({
        type: mark.type,
        ...(mark.attrs ? { attrs: { ...mark.attrs } } : {}),
      }));
    }
    return result;
  });
}

export function logicalInlineFromPm(nodes: PMNode[] | undefined): InlineNode[] {
  const result: InlineNode[] = [];
  for (const node of nodes ?? []) {
    if (node.type === 'hardBreak') {
      result.push({ type: 'hardBreak' });
      continue;
    }
    if (node.type === 'inlineImage') {
      result.push({
        type: 'inlineImage',
        attrs: {
          src: String(node.attrs?.src ?? ''),
          ...(typeof node.attrs?.alt === 'string' ? { alt: node.attrs.alt } : {}),
          ...(typeof node.attrs?.title === 'string' ? { title: node.attrs.title } : {}),
        },
      });
      continue;
    }
    if (node.type === 'text' && typeof node.text === 'string') {
      const marks: Mark[] = [];
      for (const mark of node.marks ?? []) {
        if (mark.type === 'bold' || mark.type === 'italic' || mark.type === 'strike' || mark.type === 'code') {
          marks.push({ type: mark.type as MarkType });
        } else if (mark.type === 'link') {
          marks.push({
            type: 'link',
            attrs: {
              ...(typeof mark.attrs?.href === 'string' ? { href: mark.attrs.href } : {}),
              ...(typeof mark.attrs?.title === 'string' ? { title: mark.attrs.title } : {}),
            },
          });
        }
      }
      const canonical = canonicalMarks(marks);
      result.push({ type: 'text', text: node.text, ...(canonical ? { marks: canonical } : {}) });
    }
  }
  return result;
}

function nodeInline(node: PMNode): InlineNode[] {
  if (node.type === 'paragraph' || node.type === 'heading') {
    return logicalInlineFromPm(node.content);
  }
  const result: InlineNode[] = [];
  for (const child of node.content ?? []) {
    const part = nodeInline(child);
    if (part.length > 0) {
      if (result.length > 0) {
        result.push({ type: 'hardBreak' });
      }
      result.push(...part);
    }
  }
  return result;
}

function cellContent(node: PMNode): InlineNode[] {
  const result: InlineNode[] = [];
  for (const child of node.content ?? []) {
    const part = nodeInline(child);
    if (part.length > 0) {
      if (result.length > 0) {
        result.push({ type: 'hardBreak' });
      }
      result.push(...part);
    }
  }
  return result;
}

function contentOf(node: PMNode): InlineNode[] {
  return logicalInlineFromPm(node.content);
}

export function logicalFromPm(node: PMNode): LogicalNode | null {
  const id = typeof node.attrs?.blockId === 'string' ? node.attrs.blockId : null;
  if (!id) {
    return null;
  }
  const attrs: Record<string, unknown> = {};
  for (const [key, value] of Object.entries(node.attrs ?? {})) {
    if (key === 'blockId' || value === null || value === undefined) {
      continue;
    }
    // Tiptap keeps the default `false` on every block; only a preserved blank
    // line carries the attribute so ordinary blocks do not churn the document.
    if (key === 'blankBefore' && value !== true) {
      continue;
    }
    if (key === 'frontmatter' && value !== true) {
      continue;
    }
    attrs[key] = value;
  }

  switch (node.type) {
    case 'paragraph':
      return { id, type: 'paragraph', attrs, content: contentOf(node) };
    case 'heading':
      return { id, type: 'heading', attrs, content: contentOf(node) };
    case 'tableCell':
    case 'tableHeader':
      return {
        id,
        type: 'tableCell',
        attrs: { ...attrs, ...(node.type === 'tableHeader' ? { header: true } : {}) },
        content: cellContent(node),
      };
    case 'blockquote':
    case 'bulletList':
    case 'orderedList':
    case 'listItem':
    case 'table':
    case 'tableRow':
      return {
        id,
        type: node.type,
        attrs,
        children: (node.content ?? [])
          .map(logicalFromPm)
          .filter((child): child is LogicalNode => child !== null),
      };
    case 'codeBlock':
      return {
        id,
        type: 'codeBlock',
        attrs,
        text: node.content?.map((child) => child.text ?? '').join('') ?? '',
      };
    case 'horizontalRule':
      return { id, type: 'horizontalRule', attrs };
    case 'image': {
      const imageAttrs: Record<string, unknown> = { ...attrs };
      delete imageAttrs.alt;
      delete imageAttrs.title;
      // HTML attributes arrive as strings; the document format keeps numbers.
      if (typeof imageAttrs.width !== 'number') {
        delete imageAttrs.width;
      }
      if (typeof imageAttrs.height !== 'number') {
        delete imageAttrs.height;
      }
      return {
        id,
        type: 'image',
        attrs: imageAttrs,
        src: String(node.attrs?.src ?? ''),
        altText: typeof node.attrs?.alt === 'string' ? node.attrs.alt : '',
        titleText: typeof node.attrs?.title === 'string' ? node.attrs.title : undefined,
        ...(typeof node.attrs?.width === 'number' ? { width: node.attrs.width } : {}),
        ...(typeof node.attrs?.height === 'number' ? { height: node.attrs.height } : {}),
      };
    }
    case 'rawBlock':
      return {
        id,
        type: 'raw',
        attrs,
        format: typeof node.attrs?.format === 'string' ? node.attrs.format : 'html',
        source: typeof node.attrs?.source === 'string' ? node.attrs.source : '',
      };
    default:
      return { id, type: 'paragraph', attrs, content: contentOf(node) };
  }
}

export function logicalFromPmDocument(doc: PMDocument): LogicalNode[] {
  return (doc.content ?? [])
    .map(logicalFromPm)
    .filter((node): node is LogicalNode => node !== null);
}

export function blocksToLogical(blocks: BlockNode[], lang: LangCode): LogicalNode[] {
  return blocks.map(blockToLogical.bind(null, lang));
}

function blockToLogical(lang: LangCode, node: BlockNode): LogicalNode {
  const attrs = { ...(node.attrs ?? {}) };
  switch (node.type) {
    case 'heading':
    case 'paragraph':
    case 'tableCell':
      return {
        id: node.id,
        type: node.type,
        attrs,
        content: canonicalInline(node.langs[lang]?.content ?? []),
      };
    case 'image':
      return {
        id: node.id,
        type: 'image',
        attrs,
        src: node.attrs.src,
        altText: node.alt[lang]?.text ?? '',
        ...(node.title?.[lang]?.text !== undefined ? { titleText: node.title[lang]?.text } : {}),
        ...(typeof node.attrs.width === 'number' ? { width: node.attrs.width } : {}),
        ...(typeof node.attrs.height === 'number' ? { height: node.attrs.height } : {}),
      };
    case 'codeBlock':
      return { id: node.id, type: 'codeBlock', attrs, text: codeTextFor(node, lang) };
    case 'horizontalRule':
      return { id: node.id, type: 'horizontalRule', attrs };
    case 'raw':
      return {
        id: node.id,
        type: 'raw',
        attrs,
        format: node.attrs.format,
        source: node.attrs.source,
      };
    default:
      return {
        id: node.id,
        type: node.type,
        attrs,
        children: 'children' in node ? blocksToLogical(node.children, lang) : [],
      };
  }
}

function inlineToPmCell(nodes: InlineNode[]): PMNode[] {
  return [
    {
      type: 'paragraph',
      content: createLogicalContent(nodes),
    },
  ];
}

export function logicalToPm(node: LogicalNode): PMNode {
  switch (node.type) {
    case 'paragraph':
      return { type: 'paragraph', attrs: { blockId: node.id, ...node.attrs }, content: createLogicalContent(node.content ?? []) };
    case 'heading':
      return {
        type: 'heading',
        attrs: { blockId: node.id, level: Number(node.attrs.level ?? 1), ...node.attrs },
        content: createLogicalContent(node.content ?? []),
      };
    case 'tableCell':
      return {
        type: node.attrs.header === true ? 'tableHeader' : 'tableCell',
        attrs: { blockId: node.id, ...node.attrs },
        content: inlineToPmCell(node.content ?? []),
      };
    case 'blockquote':
    case 'bulletList':
    case 'orderedList':
    case 'listItem':
    case 'table':
    case 'tableRow':
      return {
        type: node.type,
        attrs: { blockId: node.id, ...node.attrs },
        content: (node.children ?? []).map(logicalToPm),
      };
    case 'codeBlock':
      return {
        type: 'codeBlock',
        attrs: { blockId: node.id, language: node.attrs.language ?? null },
        ...(node.text ? { content: [{ type: 'text', text: node.text }] } : {}),
      };
    case 'horizontalRule':
      return { type: 'horizontalRule', attrs: { blockId: node.id } };
    case 'image':
      return {
        type: 'image',
        attrs: {
          blockId: node.id,
          src: node.src ?? node.attrs.src ?? '',
          alt: node.altText ?? null,
          title: node.titleText ?? null,
          ...(node.width !== undefined ? { width: node.width } : {}),
          ...(node.height !== undefined ? { height: node.height } : {}),
        },
      };
    case 'raw':
      return {
        type: 'rawBlock',
        attrs: {
          blockId: node.id,
          source: node.source ?? '',
          format: node.format ?? 'html',
        },
      };
    default:
      return { type: 'paragraph', attrs: { blockId: node.id }, content: [] };
  }
}

export function editorContentFromModel(doc: BilingualDocument, lang: LangCode): PMDocument {
  return {
    type: 'doc',
    content: blocksToLogical(doc.blocks, lang).map(logicalToPm),
  };
}

export function blockNodeFromLogical(node: LogicalNode, lang: LangCode): BlockNode {
  const attrs = Object.keys(node.attrs).length > 0 ? { ...node.attrs } : undefined;
  switch (node.type) {
    case 'heading':
    case 'paragraph':
    case 'tableCell':
      return { id: node.id, type: node.type, ...(attrs ? { attrs } : {}), langs: {} };
    case 'blockquote':
    case 'bulletList':
    case 'orderedList':
    case 'listItem':
    case 'table':
    case 'tableRow':
      return {
        id: node.id,
        type: node.type,
        ...(attrs ? { attrs } : {}),
        children: (node.children ?? []).map((child) => blockNodeFromLogical(child, lang)),
      };
    case 'codeBlock':
      return {
        id: node.id,
        type: 'codeBlock',
        attrs: { ...(attrs ?? {}), ...(node.attrs.language ? { language: String(node.attrs.language) } : {}) },
        langs: {
          [lang]: {
            text: node.text ?? '',
            revision: 1,
            origin: 'user',
            derivedFrom: null,
          },
        },
      };
    case 'horizontalRule':
      return { id: node.id, type: 'horizontalRule', ...(attrs ? { attrs } : {}) };
    case 'image':
      return {
        id: node.id,
        type: 'image',
        attrs: {
          ...(attrs ?? {}),
          src: String(node.src ?? node.attrs.src ?? ''),
          ...(node.width !== undefined ? { width: node.width } : {}),
          ...(node.height !== undefined ? { height: node.height } : {}),
        },
        alt: {
          [lang]: {
            text: node.altText ?? '',
            revision: 1,
            origin: 'user',
            derivedFrom: null,
          },
        },
        ...(node.titleText
          ? {
              title: {
                [lang]: {
                  text: node.titleText,
                  revision: 1,
                  origin: 'user' as const,
                  derivedFrom: null,
                },
              },
            }
          : {}),
      };
    case 'raw':
      return {
        id: node.id,
        type: 'raw',
        attrs: { format: (node.format as 'html' | 'markdown' | 'json') ?? 'html', source: node.source ?? '' },
      };
    default:
      return { id: node.id, type: 'paragraph', langs: {} };
  }
}

export function revisionMapFromBlocks(blocks: BlockNode[], lang: LangCode): Map<string, number> {
  const map = new Map<string, number>();
  const visit = (nodes: BlockNode[]) => {
    for (const node of nodes) {
      if (node.type === 'heading' || node.type === 'paragraph' || node.type === 'tableCell') {
        map.set(node.id, node.langs[lang]?.revision ?? 0);
      } else if (node.type === 'image') {
        map.set(node.id, node.alt[lang]?.revision ?? 0);
      } else if (node.type === 'codeBlock') {
        map.set(node.id, node.langs[lang]?.revision ?? 0);
      }
      if ('children' in node) {
        visit(node.children);
      }
    }
  };
  visit(blocks);
  return map;
}

export function findLogicalById(nodes: LogicalNode[], id: string): LogicalNode | undefined {
  for (const node of nodes) {
    if (node.id === id) {
      return node;
    }
    if (node.children) {
      const found = findLogicalById(node.children, id);
      if (found) {
        return found;
      }
    }
  }
  return undefined;
}
