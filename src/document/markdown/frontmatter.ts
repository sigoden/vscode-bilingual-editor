export type MarkdownEol = '\n' | '\r\n';

export interface FrontmatterExtraction {
  /** Raw YAML frontmatter, including delimiters and any following blank lines. */
  frontmatter?: string;
  body: string;
  eol: MarkdownEol;
}

function lineEnd(text: string, start: number): number {
  const lf = text.indexOf('\n', start);
  return lf === -1 ? text.length : lf + 1;
}

function lineText(text: string, start: number, end: number): string {
  return text.slice(start, end).replace(/\r?\n$/, '');
}

/**
 * Splits a leading YAML frontmatter block off a Markdown document. The raw
 * text is kept verbatim so importing and exporting can reproduce the original
 * file byte for byte, including its line endings.
 */
export function extractFrontmatter(markdown: string): FrontmatterExtraction {
  const eol: MarkdownEol = markdown.includes('\r\n') ? '\r\n' : '\n';
  const bom = markdown.startsWith('\uFEFF') ? '\uFEFF' : '';
  const source = bom ? markdown.slice(1) : markdown;

  const openEnd = lineEnd(source, 0);
  if (lineText(source, 0, openEnd).trimEnd() !== '---') {
    return { body: markdown, eol };
  }

  let cursor = openEnd;
  let closed = false;
  while (cursor < source.length) {
    const end = lineEnd(source, cursor);
    const isClosing = lineText(source, cursor, end).trim() === '---';
    cursor = end;
    if (isClosing) {
      closed = true;
      break;
    }
  }
  if (!closed) {
    return { body: markdown, eol };
  }

  while (cursor < source.length) {
    const end = lineEnd(source, cursor);
    if (lineText(source, cursor, end).trim().length > 0) {
      break;
    }
    cursor = end;
  }

  return { frontmatter: bom + source.slice(0, cursor), body: source.slice(cursor), eol };
}
