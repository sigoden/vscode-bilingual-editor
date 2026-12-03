import type { Root } from 'mdast';
import type { BilingualDocument, LangCode } from '../model';
import { markdownProcessor } from '../inline/toMarkdown';
import { createImportResult } from './mdastToBlocks';
import { extractFrontmatter } from './frontmatter';

export interface MarkdownImportOptions {
  lang: LangCode;
  secondaryLang?: LangCode;
  now?: string;
}

export function markdownToDocument(markdown: string, options: MarkdownImportOptions): BilingualDocument {
  const extracted = extractFrontmatter(markdown);
  const tree = markdownProcessor.parse(extracted.body) as Root;
  const result = createImportResult(tree, { lang: options.lang, now: options.now });
  if (options.secondaryLang && options.secondaryLang !== options.lang) {
    result.meta.secondaryLang = options.secondaryLang;
  }
  if (extracted.frontmatter !== undefined) {
    result.meta.frontmatter = extracted.frontmatter;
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
