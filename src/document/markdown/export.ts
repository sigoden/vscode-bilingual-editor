import type { BilingualDocument, LangCode } from '../model';
import { blocksToMarkdown } from './blocksToMdast';

export function documentToMarkdown(doc: BilingualDocument, lang: LangCode): string {
  return blocksToMarkdown(doc.blocks, lang);
}
