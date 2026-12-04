import type { Root } from 'mdast';
import type { BilingualDocument, LangCode } from '../model';
import { plainTextToInline } from '../model';
import { createBlockId } from '../ids';
import { markdownProcessor } from '../inline/toMarkdown';
import { createImportResult } from './mdastToBlocks';
import { extractFrontmatter } from './frontmatter';

export interface MarkdownImportOptions {
  lang: LangCode;
  secondaryLang: LangCode;
  now?: string;
}

function leadingBlankWhitespace(markdown: string): string {
  return markdown.match(/^(?:[ \t]*\r?\n)+/)?.[0] ?? '';
}

function trailingWhitespace(markdown: string): string {
  return markdown.match(/[ \t\r\n]*$/)?.[0] ?? '';
}

/**
 * Frontmatter is imported as a first paragraph marked with `attrs.frontmatter`
 * so it stays visible and translatable. The raw text, including the delimiter
 * lines and trailing blank lines, is preserved for the source export.
 */
export function markdownToDocument(markdown: string, options: MarkdownImportOptions): BilingualDocument {
  const extracted = extractFrontmatter(markdown);
  const tree = markdownProcessor.parse(extracted.body) as Root;
  const result = createImportResult(tree, {
    lang: options.lang,
    secondaryLang: options.secondaryLang,
    now: options.now,
  });
  if (extracted.frontmatter !== undefined) {
    result.blocks.unshift({
      id: createBlockId(),
      type: 'paragraph',
      attrs: { frontmatter: true },
      langs: {
        [options.lang]: {
          content: plainTextToInline(extracted.frontmatter),
          revision: 1,
          origin: 'import',
          derivedFrom: null,
        },
      },
    });
  }
  if (extracted.eol === '\r\n') {
    result.meta.eol = 'crlf';
  }
  const leading = leadingBlankWhitespace(markdown);
  if (leading.length > 0) {
    result.meta.leadingWhitespace = leading;
  }
  result.meta.eofWhitespace = trailingWhitespace(markdown.slice(leading.length));
  return {
    version: 1,
    meta: result.meta,
    blocks: result.blocks,
  };
}
