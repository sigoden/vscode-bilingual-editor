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
 * `blankBefore` stores how many blank lines preceded a block in the imported
 * Markdown. Lists and list items are serialized tightly by default, while root
 * and blockquote flows use one blank line, so the count is only stored when it
 * differs from that default. Returning the number from `join` restores the
 * exact gap, including two or more blank lines.
 */
function canJoinWithZero(left: unknown, right: unknown): boolean {
  const leftType = (left as { type?: unknown } | undefined)?.type;
  const rightType = (right as { type?: unknown } | undefined)?.type;
  if (typeof leftType !== 'string' || typeof rightType !== 'string') {
    return false;
  }
  if (leftType === 'paragraph' && rightType === 'paragraph') {
    return false;
  }
  if (leftType === 'blockquote' && rightType === 'blockquote') {
    return false;
  }
  if (leftType === 'html' && rightType === 'html') {
    return false;
  }
  if (leftType === 'list' && rightType === 'list') {
    const leftOrdered = (left as { ordered?: unknown }).ordered;
    const rightOrdered = (right as { ordered?: unknown }).ordered;
    if (leftOrdered === rightOrdered) {
      return false;
    }
  }
  return true;
}

function joinBlankBefore(left: unknown, right: unknown, parent: unknown): number | undefined {
  if (!parent || typeof parent !== 'object') {
    return undefined;
  }
  const type = (parent as { type?: unknown }).type;
  if (type !== 'root' && type !== 'blockquote' && type !== 'list' && type !== 'listItem') {
    return undefined;
  }
  const count = (right as { blankBefore?: unknown } | undefined)?.blankBefore;
  if (typeof count !== 'number') {
    return undefined;
  }
  if (count === 0 && !canJoinWithZero(left, right)) {
    return undefined;
  }
  return count;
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
