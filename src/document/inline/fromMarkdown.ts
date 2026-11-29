import type { PhrasingContent, Root } from 'mdast';
import type { InlineNode, Mark } from '../model';
import { markdownProcessor, sortMarks } from './toMarkdown';

function sameMarks(a: Mark[] | undefined, b: Mark[] | undefined): boolean {
  return JSON.stringify(a ?? []) === JSON.stringify(b ?? []);
}

function appendNode(target: InlineNode[], node: InlineNode): void {
  if (node.type === 'text' && target.length > 0) {
    const previous = target[target.length - 1];
    if (previous && previous.type === 'text' && sameMarks(previous.marks, node.marks)) {
      previous.text += node.text;
      return;
    }
  }
  target.push(node);
}

function convertChildren(children: PhrasingContent[], marks: Mark[]): InlineNode[] {
  const result: InlineNode[] = [];
  for (const child of children) {
    for (const node of convertPhrasing(child, marks)) {
      appendNode(result, node);
    }
  }
  return result;
}

function convertPhrasing(node: PhrasingContent, marks: Mark[]): InlineNode[] {
  switch (node.type) {
    case 'text':
      return [{ type: 'text', text: node.value, marks: sortMarks(marks) }];
    case 'strong':
      return convertChildren(node.children, [...marks, { type: 'bold' }]);
    case 'emphasis':
      return convertChildren(node.children, [...marks, { type: 'italic' }]);
    case 'delete':
      return convertChildren(node.children, [...marks, { type: 'strike' }]);
    case 'inlineCode':
      return [{ type: 'text', text: node.value, marks: sortMarks([...marks, { type: 'code' }]) }];
    case 'link': {
      const linkMark: Mark = { type: 'link', attrs: { href: node.url } };
      if (node.title !== undefined && node.title !== null) {
        linkMark.attrs = { ...linkMark.attrs, title: node.title };
      }
      return convertChildren(node.children, [...marks, linkMark]);
    }
    case 'image': {
      const attrs: { src: string; alt?: string; title?: string } = { src: node.url, alt: node.alt ?? '' };
      if (node.title !== undefined && node.title !== null) {
        attrs.title = node.title;
      }
      return [{ type: 'inlineImage', attrs }];
    }
    case 'break':
      return [{ type: 'hardBreak' }];
    case 'html':
      return [{ type: 'text', text: node.value }];
    case 'footnoteReference':
      return [{ type: 'text', text: `[^${node.label}]` }];
    default: {
      if ('children' in node && Array.isArray(node.children)) {
        return convertChildren(node.children as PhrasingContent[], marks);
      }
      if ('value' in node && typeof node.value === 'string') {
        return [{ type: 'text', text: node.value }];
      }
      return [];
    }
  }
}

export function phrasingToInline(children: PhrasingContent[]): InlineNode[] {
  return convertChildren(children, []);
}

export function fromMarkdownInline(markdown: string): InlineNode[] {
  if (markdown.trim().length === 0) {
    return [];
  }
  const tree = markdownProcessor.parse(markdown) as Root;
  const result: InlineNode[] = [];
  for (const child of tree.children) {
    if (child.type === 'paragraph') {
      for (const node of phrasingToInline(child.children)) {
        appendNode(result, node);
      }
    } else if (child.type === 'heading') {
      for (const node of phrasingToInline(child.children)) {
        appendNode(result, node);
      }
    } else if ('value' in child && typeof child.value === 'string') {
      appendNode(result, { type: 'text', text: child.value });
    }
  }
  return result;
}
