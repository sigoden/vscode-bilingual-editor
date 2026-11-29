import type { Root } from 'mdast';
import type { BilingualDocument, LangCode } from '../model';
import { markdownProcessor } from '../inline/toMarkdown';
import { createImportResult } from './mdastToBlocks';

export interface MarkdownImportOptions {
  lang: LangCode;
  title?: string;
  secondaryLang?: LangCode;
  now?: string;
}

export function markdownToDocument(markdown: string, options: MarkdownImportOptions): BilingualDocument {
  const tree = markdownProcessor.parse(markdown) as Root;
  const result = createImportResult(tree, { lang: options.lang, title: options.title, now: options.now });
  if (options.secondaryLang && options.secondaryLang !== options.lang) {
    result.meta.secondaryLang = options.secondaryLang;
  }
  return {
    version: 1,
    meta: result.meta,
    blocks: result.blocks,
  };
}
