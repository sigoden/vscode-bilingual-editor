import type { BilingualDocument, BlockNode, LangCode, LeafBlock } from '../model';
import { inlineToPlainText } from '../model';
import { blocksToMarkdown } from './blocksToMdast';

function toEol(text: string, eol: '\n' | '\r\n'): string {
  return text.replace(/\r?\n/g, eol);
}

function isFrontmatterBlock(node: BlockNode | undefined): node is LeafBlock {
  return node?.type === 'paragraph' && node.attrs?.frontmatter === true;
}

function applyEofWhitespace(markdown: string, eofWhitespace: string | undefined): string {
  if (eofWhitespace === undefined) {
    return markdown;
  }
  return markdown.replace(/[ \t\n]*$/, '') + eofWhitespace;
}

function renderMarkdown(doc: BilingualDocument, lang: LangCode): string {
  const [first, ...rest] = doc.blocks;
  if (isFrontmatterBlock(first)) {
    const slot = first.langs[lang];
    const fallback = first.langs[doc.meta.primaryLang];
    const nodes = slot && slot.content.length > 0 ? slot.content : fallback?.content ?? [];
    const body = rest.length > 0 ? blocksToMarkdown(rest, lang) : '';
    const prefix = inlineToPlainText(nodes);
    if (prefix.length === 0) {
      return applyEofWhitespace(body, doc.meta.eofWhitespace);
    }
    // With no body content the frontmatter raw text is the whole document and
    // already carries its own trailing whitespace; stripping it with the file
    // suffix would remove the separator when the target side is untranslated.
    if (body.trim().length === 0) {
      return prefix;
    }
    const separated = prefix.endsWith('\n') ? prefix : `${prefix}\n`;
    return separated + applyEofWhitespace(body, doc.meta.eofWhitespace);
  }
  return applyEofWhitespace(blocksToMarkdown(doc.blocks, lang), doc.meta.eofWhitespace);
}

/**
 * The frontmatter paragraph holds the raw YAML text verbatim so the source
 * export reproduces the imported frontmatter, including blank lines after the
 * closing delimiter. It is written outside the Markdown tree to avoid escaping.
 * Leading blank lines and the trailing whitespace run are restored separately
 * because the Markdown tree does not represent either.
 */
export function documentToMarkdown(doc: BilingualDocument, lang: LangCode): string {
  const eol = doc.meta.eol === 'crlf' ? '\r\n' : '\n';
  const leading = doc.meta.leadingWhitespace ?? '';
  return toEol(leading + renderMarkdown(doc, lang), eol);
}
