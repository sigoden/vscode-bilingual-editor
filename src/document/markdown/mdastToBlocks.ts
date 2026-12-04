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
import type { BlockNode, DocumentMeta, LangCode, LeafBlock, TextSlot } from '../model';
import { createBlockId } from '../ids';
import { phrasingToInline } from '../inline/fromMarkdown';
import { markdownStringifier } from '../inline/toMarkdown';

export interface ImportOptions {
  lang: LangCode;
  secondaryLang: LangCode;
  now?: string;
}

export interface ImportResult {
  meta: DocumentMeta;
  blocks: BlockNode[];
}

interface Positioned {
  position?: { start: { line: number }; end: { line: number } };
}

function blankLinesBefore(node: Positioned, previous: Positioned | undefined): number | undefined {
  if (!previous?.position || !node.position) {
    return undefined;
  }
  return Math.max(0, node.position.start.line - previous.position.end.line - 1);
}

/**
 * Returns the blank-line count to store on a block, or undefined when the
 * parent's canonical spacing already applies. Root and blockquote flows use one
 * blank line by default; lists and list items use none.
 */
function spacingFor(
  node: Positioned,
  previous: Positioned | undefined,
  canonical: number,
): number | undefined {
  const count = blankLinesBefore(node, previous);
  return count === undefined || count === canonical ? undefined : count;
}

function withBlankBefore(
  attrs: Record<string, unknown> | undefined,
  blankBefore: number | undefined,
): Record<string, unknown> | undefined {
  if (blankBefore === undefined) {
    return attrs;
  }
  return { ...(attrs ?? {}), blankBefore };
}

function leaf(
  type: 'heading' | 'paragraph' | 'tableCell',
  content: PhrasingContent[],
  lang: LangCode,
  attrs?: Record<string, unknown>,
  blankBefore?: number,
): LeafBlock {
  const merged = withBlankBefore(attrs, blankBefore);
  return {
    id: createBlockId(),
    type,
    ...(merged ? { attrs: merged } : {}),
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

function textSlot(text: string): TextSlot {
  return { text, revision: 1, origin: 'import', derivedFrom: null };
}

function rawBlock(
  node: RootContent | BlockContent | DefinitionContent,
  format: 'markdown' | 'html',
  blankBefore?: number,
): BlockNode {
  const source =
    format === 'html' && 'value' in node && typeof node.value === 'string'
      ? node.value
      : markdownStringifier.stringify({ type: 'root', children: [node as RootContent] }).trimEnd();
  const attrs: { format: 'markdown' | 'html'; source: string; [key: string]: unknown } = {
    format,
    source,
  };
  if (blankBefore !== undefined) {
    attrs.blankBefore = blankBefore;
  }
  return {
    id: createBlockId(),
    type: 'raw',
    attrs,
  };
}

function convertListItem(item: ListItem, lang: LangCode, blankBefore?: number): BlockNode {
  const children: BlockNode[] = [];
  let previous: ListItem['children'][number] | undefined;
  for (const child of item.children) {
    const converted = convertFlow(child, lang, spacingFor(child, previous, 0));
    children.push(...converted);
    previous = child;
  }
  const attrs: Record<string, unknown> = {};
  if (item.checked !== null && item.checked !== undefined) {
    attrs.checked = item.checked;
  }
  const merged = withBlankBefore(attrs, blankBefore);
  return {
    id: createBlockId(),
    type: 'listItem',
    ...(merged ? { attrs: merged } : {}),
    children,
  };
}

function convertTable(table: Table, lang: LangCode, blankBefore?: number): BlockNode {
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
  const attrs = withBlankBefore(
    table.align && table.align.length > 0 ? { align: table.align } : undefined,
    blankBefore,
  );
  return {
    id: createBlockId(),
    type: 'table',
    ...(attrs ? { attrs } : {}),
    children: rows,
  };
}

function convertFlow(node: RootContent, lang: LangCode, blankBefore?: number): BlockNode[] {
  switch (node.type) {
    case 'heading':
      return [leaf('heading', node.children, lang, { level: node.depth }, blankBefore)];
    case 'paragraph': {
      if (node.children.length === 1 && node.children[0]?.type === 'image') {
        const image = node.children[0];
        const attrs: { src: string; [key: string]: unknown } = { src: image.url };
        if (blankBefore !== undefined) {
          attrs.blankBefore = blankBefore;
        }
        return [
          {
            id: createBlockId(),
            type: 'image',
            attrs,
            alt: { [lang]: textSlot(image.alt ?? '') },
            ...(image.title !== null && image.title !== undefined
              ? { title: { [lang]: textSlot(image.title) } }
              : {}),
          },
        ];
      }
      return [leaf('paragraph', node.children, lang, undefined, blankBefore)];
    }
    case 'blockquote': {
      const attrs = withBlankBefore(undefined, blankBefore);
      return [
        {
          id: createBlockId(),
          type: 'blockquote',
          ...(attrs ? { attrs } : {}),
          children: node.children.flatMap((child, index) =>
            convertFlow(child, lang, spacingFor(child, node.children[index - 1], 1)),
          ),
        },
      ];
    }
    case 'list': {
      const ordered = node.ordered === true;
      const baseAttrs: Record<string, unknown> = {};
      if (ordered && node.start !== null && node.start !== undefined && node.start !== 1) {
        baseAttrs.start = node.start;
      }
      const attrs = withBlankBefore(baseAttrs, blankBefore);
      return [
        {
          id: createBlockId(),
          type: ordered ? 'orderedList' : 'bulletList',
          ...(attrs ? { attrs } : {}),
          children: node.children.map((item, index) =>
            convertListItem(item, lang, spacingFor(item, node.children[index - 1], 0)),
          ),
        },
      ];
    }
    case 'code': {
      const attrs: { language?: string; [key: string]: unknown } = {};
      if (node.lang) {
        attrs.language = node.lang;
      }
      if (blankBefore !== undefined) {
        attrs.blankBefore = blankBefore;
      }
      return [
        {
          id: createBlockId(),
          type: 'codeBlock',
          attrs,
          langs: {
            [lang]: {
              text: node.value,
              revision: 1,
              origin: 'import',
              derivedFrom: null,
            },
          },
        },
      ];
    }
    case 'table':
      return [convertTable(node, lang, blankBefore)];
    case 'thematicBreak': {
      const attrs = withBlankBefore(undefined, blankBefore);
      return [{ id: createBlockId(), type: 'horizontalRule', ...(attrs ? { attrs } : {}) }];
    }
    case 'html':
      return [rawBlock(node, 'html', blankBefore)];
    case 'definition':
    case 'footnoteDefinition':
      return [rawBlock(node, 'markdown', blankBefore)];
    default:
      if ('value' in node && typeof node.value === 'string' && node.value.trim().length > 0) {
        return [rawBlock(node, 'markdown', blankBefore)];
      }
      return [];
  }
}

export function mdastToBlocks(tree: Root, lang: LangCode): BlockNode[] {
  return tree.children.flatMap((child, index) =>
    convertFlow(child, lang, spacingFor(child, tree.children[index - 1], 1)),
  );
}

export function createImportResult(tree: Root, options: ImportOptions): ImportResult {
  const blocks = mdastToBlocks(tree, options.lang);
  const now = options.now ?? new Date().toISOString();
  return {
    meta: {
      primaryLang: options.lang,
      secondaryLang: options.secondaryLang,
      createdAt: now,
      updatedAt: now,
    },
    blocks,
  };
}
