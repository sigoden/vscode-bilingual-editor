import type {
  BlockContent,
  DefinitionContent,
  ListItem,
  PhrasingContent,
  Root,
  RootContent,
  Table,
  TableCell,
  TableRow,
} from 'mdast';
import { toString as mdastToString } from 'mdast-util-to-string';
import type { BlockNode, DocumentMeta, LangCode, LeafBlock, TextSlot } from '../model';
import { createBlockId } from '../ids';
import { phrasingToInline } from '../inline/fromMarkdown';
import { markdownStringifier } from '../inline/toMarkdown';

export interface ImportOptions {
  lang: LangCode;
  title?: string;
  now?: string;
}

export interface ImportResult {
  meta: DocumentMeta;
  blocks: BlockNode[];
}

function leaf(
  type: 'heading' | 'paragraph' | 'tableCell',
  content: PhrasingContent[],
  lang: LangCode,
  attrs?: Record<string, unknown>,
): LeafBlock {
  return {
    id: createBlockId(),
    type,
    ...(attrs ? { attrs } : {}),
    langs: {
      [lang]: {
        content: phrasingToInline(content),
        revision: 1,
        origin: 'import',
        derivedFrom: null,
      },
    },
  };
}

function textSlot(text: string, lang: LangCode): TextSlot {
  return { text, revision: 1, origin: 'import', derivedFrom: null };
}

function rawBlock(node: RootContent | BlockContent | DefinitionContent, format: 'markdown' | 'html'): BlockNode {
  const source =
    format === 'html' && 'value' in node && typeof node.value === 'string'
      ? node.value
      : markdownStringifier.stringify({ type: 'root', children: [node as RootContent] }).trimEnd();
  return {
    id: createBlockId(),
    type: 'raw',
    attrs: { format, source },
  };
}

function convertListItem(item: ListItem, lang: LangCode): BlockNode {
  const children: BlockNode[] = [];
  for (const child of item.children) {
    const converted = convertFlow(child, lang);
    children.push(...converted);
  }
  return {
    id: createBlockId(),
    type: 'listItem',
    ...(item.checked !== null && item.checked !== undefined ? { attrs: { checked: item.checked } } : {}),
    children,
  };
}

function convertTable(table: Table, lang: LangCode): BlockNode {
  const rows: BlockNode[] = table.children.map((row: TableRow) => {
    const cells: BlockNode[] = row.children.map((cell: TableCell, column: number) => {
      const node = leaf('tableCell', cell.children, lang, {
        ...(row === table.children[0] ? { header: true } : {}),
        ...(table.align?.[column] ? { align: table.align[column] } : {}),
      });
      return node;
    });
    return { id: createBlockId(), type: 'tableRow', children: cells };
  });
  return {
    id: createBlockId(),
    type: 'table',
    ...(table.align && table.align.length > 0 ? { attrs: { align: table.align } } : {}),
    children: rows,
  };
}

function convertFlow(node: RootContent, lang: LangCode): BlockNode[] {
  switch (node.type) {
    case 'heading':
      return [leaf('heading', node.children, lang, { level: node.depth })];
    case 'paragraph': {
      if (node.children.length === 1 && node.children[0]?.type === 'image') {
        const image = node.children[0];
        return [
          {
            id: createBlockId(),
            type: 'image',
            attrs: { src: image.url },
            alt: { [lang]: textSlot(image.alt ?? '', lang) },
            ...(image.title !== null && image.title !== undefined
              ? { title: { [lang]: textSlot(image.title, lang) } }
              : {}),
          },
        ];
      }
      return [leaf('paragraph', node.children, lang)];
    }
    case 'blockquote':
      return [
        {
          id: createBlockId(),
          type: 'blockquote',
          children: node.children.flatMap((child) => convertFlow(child, lang)),
        },
      ];
    case 'list': {
      const ordered = node.ordered === true;
      return [
        {
          id: createBlockId(),
          type: ordered ? 'orderedList' : 'bulletList',
          ...(ordered && node.start !== null && node.start !== undefined && node.start !== 1
            ? { attrs: { start: node.start } }
            : {}),
          children: node.children.map((item) => convertListItem(item, lang)),
        },
      ];
    }
    case 'code':
      return [
        {
          id: createBlockId(),
          type: 'codeBlock',
          attrs: node.lang ? { language: node.lang } : {},
          text: node.value,
        },
      ];
    case 'table':
      return [convertTable(node, lang)];
    case 'thematicBreak':
      return [{ id: createBlockId(), type: 'horizontalRule' }];
    case 'html':
      return [rawBlock(node, 'html')];
    case 'definition':
    case 'footnoteDefinition':
      return [rawBlock(node, 'markdown')];
    default:
      if ('value' in node && typeof node.value === 'string' && node.value.trim().length > 0) {
        return [rawBlock(node, 'markdown')];
      }
      return [];
  }
}

export function mdastToBlocks(tree: Root, lang: LangCode): { blocks: BlockNode[]; title: string } {
  const blocks = tree.children.flatMap((child) => convertFlow(child, lang));
  const heading = tree.children.find((child) => child.type === 'heading');
  const title = heading ? mdastToString(heading).trim() : '';
  return { blocks, title };
}

export function createImportResult(tree: Root, options: ImportOptions): ImportResult {
  const { blocks, title: headingTitle } = mdastToBlocks(tree, options.lang);
  const now = options.now ?? new Date().toISOString();
  return {
    meta: {
      title: options.title ?? (headingTitle || 'Untitled'),
      primaryLang: options.lang,
      secondaryLang: options.lang.toLowerCase().startsWith('en') ? 'zh-CN' : 'en',
      createdAt: now,
      updatedAt: now,
    },
    blocks,
  };
}
