import type { BilingualDocument, LangCode } from '../model';
import { blocksToMarkdown } from './blocksToMdast';

function toEol(text: string, eol: '\n' | '\r\n'): string {
  return text.replace(/\r?\n/g, eol);
}

export function documentToMarkdown(doc: BilingualDocument, lang: LangCode): string {
  const eol = doc.meta.eol === 'crlf' ? '\r\n' : '\n';
  const body = toEol(blocksToMarkdown(doc.blocks, lang), eol);
  const frontmatter = doc.meta.frontmatter;
  if (frontmatter === undefined) {
    return body;
  }
  return frontmatter + (doc.blocks.length > 0 ? body : '');
}
