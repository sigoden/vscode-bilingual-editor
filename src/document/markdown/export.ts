import type { BilingualDocument, BlockNode, LangCode, LeafBlock } from '../model';
import { inlineToPlainText } from '../model';
import { blocksToMarkdown } from './blocksToMdast';

function toEol(text: string, eol: '\n' | '\r\n'): string {
  return text.replace(/\r?\n/g, eol);
}

function isFrontmatterBlock(node: BlockNode | undefined): node is LeafBlock {
  return node?.type === 'paragraph' && node.attrs?.frontmatter === true;
}

/**
 * The frontmatter paragraph holds the raw YAML text verbatim so the source
 * export reproduces the imported frontmatter, including blank lines after the
 * closing delimiter. It is written outside the Markdown tree to avoid escaping.
 */
export function documentToMarkdown(doc: BilingualDocument, lang: LangCode): string {
  const eol = doc.meta.eol === 'crlf' ? '\r\n' : '\n';
  const [first, ...rest] = doc.blocks;
  if (isFrontmatterBlock(first)) {
    const slot = first.langs[lang];
    const fallback = first.langs[doc.meta.primaryLang];
    const nodes = slot && slot.content.length > 0 ? slot.content : fallback?.content ?? [];
    const body = rest.length > 0 ? blocksToMarkdown(rest, lang) : '';
    const prefix = inlineToPlainText(nodes);
    if (prefix.length === 0) {
      return toEol(body, eol);
    }
    const separated = prefix.endsWith('\n') || body.length === 0 ? prefix : `${prefix}\n`;
    return toEol(separated + body, eol);
  }
  return toEol(blocksToMarkdown(doc.blocks, lang), eol);
}
