import type {
  BlockContent,
  Code,
  Heading,
  Image,
  List,
  ListItem,
  Paragraph,
  PhrasingContent,
  Root,
  RootContent,
  Table,
  TableCell,
  TableRow,
} from 'mdast';
import type { BlockNode, ContainerBlock, ImageBlock, LangCode, LeafBlock, RawBlock } from '../model';
import { codeTextFor } from '../model';
import { inlineToPhrasing, markdownStringifier } from '../inline/toMarkdown';

function leafContent(leaf: LeafBlock, lang: LangCode): PhrasingContent[] {
  const slot = leaf.langs[lang];
  return slot ? inlineToPhrasing(slot.content) : [];
}

function imageNode(image: ImageBlock, lang: LangCode): Image {
  return {
    type: 'image',
    url: image.attrs.src,
    alt: image.alt[lang]?.text ?? '',
    ...(image.title?.[lang]?.text !== undefined ? { title: image.title[lang]?.text } : {}),
  };
}

function rawNode(node: RawBlock): RootContent {
  return { type: 'html', value: node.attrs.source };
}

interface SpacedNode {
  blankBefore?: number;
}

function markBlankBefore<T extends RootContent>(node: T, source: BlockNode): T {
  const count = source.attrs?.blankBefore;
  if (typeof count === 'number') {
    (node as T & SpacedNode).blankBefore = count;
  }
  return node;
}

function blockToFlow(node: BlockNode, lang: LangCode): RootContent[] {
  return blockToFlowNode(node, lang).map((child) => markBlankBefore(child, node));
}

function blockToFlowNode(node: BlockNode, lang: LangCode): RootContent[] {
  switch (node.type) {
    case 'heading': {
      const level = typeof node.attrs?.level === 'number' ? node.attrs.level : 1;
      const heading: Heading = {
        type: 'heading',
        depth: Math.min(6, Math.max(1, level)) as Heading['depth'],
        children: leafContent(node, lang),
      };
      return [heading];
    }
    case 'paragraph': {
      const paragraph: Paragraph = { type: 'paragraph', children: leafContent(node, lang) };
      return [paragraph];
    }
    case 'blockquote':
      return [
        {
          type: 'blockquote',
          children: node.children.flatMap((child) => blockToFlow(child, lang)) as BlockContent[],
        },
      ];
    case 'bulletList':
    case 'orderedList': {
      const list: List = {
        type: 'list',
        ordered: node.type === 'orderedList',
        start: node.type === 'orderedList' && typeof node.attrs?.start === 'number' ? node.attrs.start : null,
        spread: false,
        children: node.children.map((child) => blockToListItem(child, lang)),
      };
      return [list];
    }
    case 'table':
      return [blockToTable(node, lang)];
    case 'codeBlock': {
      const code: Code = {
        type: 'code',
        lang: node.attrs.language ?? null,
        meta: null,
        value: codeTextFor(node, lang),
      };
      return [code];
    }
    case 'horizontalRule':
      return [{ type: 'thematicBreak' }];
    case 'image': {
      const paragraph: Paragraph = { type: 'paragraph', children: [imageNode(node, lang)] };
      return [paragraph];
    }
    case 'raw':
      return [rawNode(node)];
    case 'listItem':
    case 'tableRow':
    case 'tableCell':
      return [];
    default:
      return [];
  }
}

function blockToListItem(node: BlockNode, lang: LangCode): ListItem {
  if (node.type !== 'listItem') {
    return { type: 'listItem', spread: false, children: [{ type: 'paragraph', children: [] }] };
  }
  const children = node.children.flatMap((child) => blockToFlow(child, lang)) as BlockContent[];
  const item: ListItem = {
    type: 'listItem',
    spread: false,
    ...(typeof node.attrs?.checked === 'boolean' ? { checked: node.attrs.checked } : {}),
    children: children.length > 0 ? children : [{ type: 'paragraph', children: [] }],
  };
  return markBlankBefore(item, node);
}

function blockToTable(node: BlockNode, lang: LangCode): Table {
  if (node.type !== 'table') {
    return { type: 'table', children: [] };
  }
  const align = Array.isArray(node.attrs?.align) ? (node.attrs?.align as Table['align']) : undefined;
  const rows: TableRow[] = node.children
    .filter((row): row is ContainerBlock => row.type === 'tableRow')
    .map((row) => {
      const cells: TableCell[] = row.children
        .filter((cell): cell is LeafBlock => cell.type === 'tableCell')
        .map((cell) => ({ type: 'tableCell', children: leafContent(cell, lang) }));
      return { type: 'tableRow', children: cells };
    });
  return {
    type: 'table',
    ...(align ? { align } : {}),
    children: rows,
  };
}

export function blocksToMdast(blocks: BlockNode[], lang: LangCode): Root {
  const children = blocks.flatMap((node) => blockToFlow(node, lang)) as RootContent[];
  return { type: 'root', children };
}

export function blocksToMarkdown(blocks: BlockNode[], lang: LangCode): string {
  const tree = blocksToMdast(blocks, lang);
  const output = markdownStringifier.stringify(tree);
  return output.endsWith('\n') ? output : `${output}\n`;
}
