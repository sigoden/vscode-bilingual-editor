import type { PhrasingContent, Root, Paragraph } from 'mdast';
import { unified } from 'unified';
import remarkParse from 'remark-parse';
import remarkGfm from 'remark-gfm';
import remarkStringify from 'remark-stringify';
import type { InlineNode, Mark } from '../model';

const MARK_ORDER: Record<string, number> = {
  bold: 0,
  italic: 1,
  strike: 2,
  code: 3,
  link: 4,
};

export const markdownProcessor = unified().use(remarkParse).use(remarkGfm);

/**
 * Lists are serialized tight by default. `blankBefore` on a list item or on a
 * block inside a list item restores the blank line that was present in the
 * imported Markdown, which `spread` alone cannot express for irregular lists.
 */
function joinBlankBefore(_left: unknown, right: unknown, parent: unknown): boolean | undefined {
  if (!parent || typeof parent !== 'object') {
    return undefined;
  }
  const type = (parent as { type?: unknown }).type;
  if (type !== 'list' && type !== 'listItem') {
    return undefined;
  }
  if (
    right &&
    typeof right === 'object' &&
    (right as { blankBefore?: unknown }).blankBefore === true
  ) {
    return true;
  }
  return undefined;
}

export const markdownStringifier = unified().use(remarkGfm).use(remarkStringify, {
  bullet: '-',
  emphasis: '*',
  strong: '*',
  fence: '`',
  fences: true,
  listItemIndent: 'one',
  rule: '-',
  ruleRepetition: 3,
  setext: false,
  closeAtx: false,
  incrementListMarker: true,
  tablePipeAlign: true,
  tableCellPadding: true,
  join: [joinBlankBefore],
} as never);

export function sortMarks(marks: Mark[] | undefined): Mark[] {
  if (!marks || marks.length === 0) {
    return [];
  }
  return [...marks].sort((a, b) => (MARK_ORDER[a.type] ?? 9) - (MARK_ORDER[b.type] ?? 9));
}

export function inlineNodeToPhrasing(node: InlineNode): PhrasingContent {
  if (node.type === 'hardBreak') {
    return { type: 'break' };
  }
  if (node.type === 'inlineImage') {
    const image: PhrasingContent = {
      type: 'image',
      url: node.attrs.src,
      alt: node.attrs.alt ?? '',
    };
    if (node.attrs.title !== undefined) {
      image.title = node.attrs.title;
    }
    return image;
  }

  const marks = sortMarks(node.marks);
  let result: PhrasingContent | null = null;
  const linkMark = marks.find((mark) => mark.type === 'link');
  const codeMark = marks.find((mark) => mark.type === 'code');

  if (codeMark) {
    result = { type: 'inlineCode', value: node.text };
  } else {
    result = { type: 'text', value: node.text };
  }

  for (const mark of marks) {
    if (mark.type === 'code' || mark.type === 'link') {
      continue;
    }
    if (mark.type === 'bold') {
      result = { type: 'strong', children: [result] };
    } else if (mark.type === 'italic') {
      result = { type: 'emphasis', children: [result] };
    } else if (mark.type === 'strike') {
      result = { type: 'delete', children: [result] };
    }
  }

  if (linkMark) {
    const link: PhrasingContent = {
      type: 'link',
      url: linkMark.attrs?.href ?? '',
      children: [result],
    };
    if (linkMark.attrs?.title !== undefined) {
      link.title = linkMark.attrs.title;
    }
    result = link;
  }

  return result;
}

export function inlineToPhrasing(nodes: InlineNode[]): PhrasingContent[] {
  return nodes.map(inlineNodeToPhrasing);
}

export function inlineToMarkdown(nodes: InlineNode[]): string {
  if (nodes.length === 0) {
    return '';
  }
  const paragraph: Paragraph = {
    type: 'paragraph',
    children: nodes.map(inlineNodeToPhrasing),
  };
  const root: Root = { type: 'root', children: [paragraph] };
  const output = markdownStringifier.stringify(root);
  return output.replace(/\n$/, '');
}
