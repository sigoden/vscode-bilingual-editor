import type { Root } from 'mdast';
import type { BilingualDocument, LangCode } from '../model';
import { plainTextToInline } from '../model';
import { createBlockId } from '../ids';
import { markdownProcessor } from '../inline/toMarkdown';
import { createImportResult } from './mdastToBlocks';
import { extractFrontmatter } from './frontmatter';

export interface MarkdownImportOptions {
  lang: LangCode;
  secondaryLang?: LangCode;
  now?: string;
}

/**
 * Frontmatter is imported as a first paragraph marked with `attrs.frontmatter`
 * so it stays visible and translatable. The raw text, including the delimiter
 * lines and trailing blank lines, is preserved for the source export.
 */
export function markdownToDocument(markdown: string, options: MarkdownImportOptions): BilingualDocument {
  const extracted = extractFrontmatter(markdown);
  const tree = markdownProcessor.parse(extracted.body) as Root;
  const result = createImportResult(tree, { lang: options.lang, now: options.now });
  if (options.secondaryLang && options.secondaryLang !== options.lang) {
    result.meta.secondaryLang = options.secondaryLang;
  }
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
  return {
    version: 1,
    meta: result.meta,
    blocks: result.blocks,
  };
}
