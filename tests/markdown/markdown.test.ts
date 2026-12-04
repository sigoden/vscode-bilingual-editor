import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { markdownToDocument } from '../../src/document/markdown/import';
import { documentToMarkdown } from '../../src/document/markdown/export';
import { serializeDocument } from '../../src/document/serialize';
import { parseText } from '../../src/document/migration';
import { buildPreparedRequest, collectUnits, unitSourceText } from '../../src/translation/units';
import { applyValidatedTranslation, validateUnitOutput } from '../../src/translation/guard';
import type { BlockNode } from '../../src/document/model';

const markdown = readFileSync(join(__dirname, 'fixtures', 'article.md'), 'utf8');

function flatten(blocks: BlockNode[]): BlockNode[] {
  const result: BlockNode[] = [];
  for (const block of blocks) {
    result.push(block);
    if ('children' in block) {
      result.push(...flatten(block.children));
    }
  }
  return result;
}

describe('markdown import', () => {
  const doc = markdownToDocument(markdown, { lang: 'en', secondaryLang: 'zh-CN', now: '2026-01-01T00:00:00.000Z' });

  it('maps the supported block subset', () => {
    const types = flatten(doc.blocks).map((block) => block.type);
    expect(types).toContain('heading');
    expect(types).toContain('paragraph');
    expect(types).toContain('blockquote');
    expect(types).toContain('bulletList');
    expect(types).toContain('orderedList');
    expect(types).toContain('listItem');
    expect(types).toContain('codeBlock');
    expect(types).toContain('table');
    expect(types).toContain('tableRow');
    expect(types).toContain('tableCell');
    expect(types).toContain('image');
    expect(types).toContain('horizontalRule');
    expect(types).toContain('raw');
  });

  it('imports meta without a title field', () => {
    expect(doc.meta).not.toHaveProperty('title');
    expect(doc.meta).toMatchObject({ primaryLang: 'en', secondaryLang: 'zh-CN' });
  });

  it('only fills the imported language slot', () => {
    const first = doc.blocks[0];
    expect(first && first.type === 'heading' ? first.langs.en?.origin : undefined).toBe('import');
    expect(first && first.type === 'heading' ? first.langs['zh-CN'] : 'missing').toBeUndefined();
  });

  it('imports code block text into the source language slot only', () => {
    const code = flatten(doc.blocks).find((block) => block.type === 'codeBlock');
    expect(code && code.type === 'codeBlock' ? code.langs.en?.text : undefined).toBe(
      'const value = 42;\nconsole.log(value);',
    );
    expect(code && code.type === 'codeBlock' ? code.langs.en?.origin : undefined).toBe('import');
    expect(code && code.type === 'codeBlock' ? code.langs['zh-CN'] : 'missing').toBeUndefined();
  });
});

describe('markdown export', () => {
  const doc = markdownToDocument(markdown, { lang: 'en', secondaryLang: 'zh-CN', now: '2026-01-01T00:00:00.000Z' });

  it('is deterministic and preserves structure', () => {
    const first = documentToMarkdown(doc, 'en');
    const second = documentToMarkdown(doc, 'en');
    expect(first).toBe(second);
    expect(first).toContain('# Building a Reliable Editor');
    expect(first).toContain('**bold**');
    expect(first).toContain('`inline code`');
    expect(first).toContain('[link](https://example.com "Example")');
    expect(first).toContain('1. First item');
    expect(first).toContain('- Nested bullet');
    expect(first).toContain('| Name ');
    expect(first).toContain('| Value |');
    expect(first).toContain('const value = 42;');
    expect(first).toContain('![A diagram](./diagram.png "Diagram")');
    expect(first).toContain('Raw HTML block');
  });

  it('exports empty paragraphs for missing slots while keeping raw passthrough', () => {
    const empty = documentToMarkdown(doc, 'zh-CN');
    expect(empty).not.toContain('Building a Reliable Editor');
    expect(empty).not.toContain('A paragraph with');
    expect(empty).not.toContain('const value = 42;');
    expect(empty).toContain('Raw HTML block');
    expect(empty.trim().length).toBeLessThan(markdown.length);
  });
});

describe('json round trip', () => {
  it('model -> json -> model is exact', () => {
    const doc = markdownToDocument(markdown, { lang: 'en', secondaryLang: 'zh-CN' });
    const json = serializeDocument(doc);
    const parsed = parseText(json);
    expect(serializeDocument(parsed)).toBe(json);
  });

  it('preserves end-of-line metadata', () => {
    const doc = markdownToDocument('---\r\nname: demo\r\n---\r\n\r\nBody\r\n', { lang: 'en', secondaryLang: 'zh-CN' });
    const json = serializeDocument(doc);
    const parsed = parseText(json);
    expect(parsed.meta.eol).toBe('crlf');
    expect(parsed.meta).not.toHaveProperty('frontmatter');
    expect(serializeDocument(parsed)).toBe(json);
  });
});

describe('markdown formatting preservation', () => {
  function roundTrip(markdown: string): string {
    return documentToMarkdown(markdownToDocument(markdown, { lang: 'en', secondaryLang: 'zh-CN' }), 'en');
  }

  it('keeps irregular blank lines inside and between list items', () => {
    const source = [
      '- First item',
      '- Second item:',
      '',
      '  ```bash',
      '  echo hi',
      '  ```',
      '',
      '  After the code.',
      '',
      '- Third item',
      '',
      '1. One',
      '2. Two',
      '',
      '   Continued.',
      '',
      '3. Three',
      '',
    ].join('\n');
    expect(roundTrip(source)).toBe(source);
  });

  it('keeps tight lists tight', () => {
    const source = '- One\n- Two\n\n1. First\n2. Second\n';
    expect(roundTrip(source)).toBe(source);
  });

  it('preserves CRLF and keeps list spacing', () => {
    const source = '- One\r\n\r\n- Two\r\n';
    expect(roundTrip(source)).toBe(source);
  });

  it('keeps a missing final newline', () => {
    const source = '# Title\n\nBody';
    expect(roundTrip(source)).toBe(source);
  });

  it('keeps multiple blank lines at end of file', () => {
    const source = '# Title\n\nBody\n\n\n';
    expect(roundTrip(source)).toBe(source);
  });

  it('keeps CRLF without a final newline', () => {
    const source = '# Title\r\n\r\nBody';
    expect(roundTrip(source)).toBe(source);
  });

  it('keeps multiple blank lines between blocks and lists', () => {
    const source = 'A\n\n\nB\n\n\n- One\n\n\n- Two\n\n\nAfter\n\n\n# Head\n';
    expect(roundTrip(source)).toBe(source);
  });

  it('keeps multiple blank lines inside list items and blockquotes', () => {
    const source = [
      '- One',
      '',
      '',
      '  Second paragraph',
      '',
      '',
      '  - Nested',
      '',
      '',
      '- Two',
      '',
      '> Quote',
      '>',
      '>',
      '> Second',
      '',
    ].join('\n');
    expect(roundTrip(source)).toBe(source);
  });

  it('keeps adjacent blocks with no blank line', () => {
    expect(roundTrip('# A\n# B\nBody\n- One\n# C\n')).toBe('# A\n# B\nBody\n- One\n# C\n');
    expect(roundTrip('- One\n> Quote\n')).toBe('- One\n> Quote\n');
  });

  it('keeps leading blank lines and their whitespace', () => {
    expect(roundTrip('\n\nBody\n')).toBe('\n\nBody\n');
    expect(roundTrip('  \n\t\nBody\n')).toBe('  \n\t\nBody\n');
  });

  it('keeps trailing whitespace after the last line', () => {
    expect(roundTrip('Body\n   ')).toBe('Body\n   ');
    expect(roundTrip('Body\n\n  \n')).toBe('Body\n\n  \n');
    expect(roundTrip('Body  \n')).toBe('Body  \n');
  });

  it('keeps CRLF with multiple blank lines', () => {
    const source = '---\r\na: 1\r\n---\r\n\r\n\r\n- One\r\n\r\n\r\n- Two\r\n\r\n';
    expect(roundTrip(source)).toBe(source);
  });

  it('keeps multiple blank lines before other block types', () => {
    const source =
      'A\n\n\n![x](./y.png)\n\n\n```ts\nx\n```\n\n\n---\n\n\n<div>raw</div>\n';
    expect(roundTrip(source)).toBe(source);
  });

  it('round-trips a whitespace-only document', () => {
    expect(roundTrip('\n\n')).toBe('\n\n');
    expect(roundTrip('  \n\t\n')).toBe('  \n\t\n');
  });

  it('keeps end-of-file blank lines after a frontmatter body', () => {
    const source = '---\nname: demo\n---\n\nBody\n\n';
    expect(roundTrip(source)).toBe(source);
  });

  it('keeps the frontmatter visible and translatable', () => {
    const source = '---\nname: demo\ndescription: hello\n---\n\nBody\n';
    const doc = markdownToDocument(source, { lang: 'en', secondaryLang: 'zh-CN' });
    expect(doc.meta).not.toHaveProperty('frontmatter');
    const frontmatter = doc.blocks[0];
    expect(frontmatter?.type).toBe('paragraph');
    expect(
      frontmatter?.type === 'paragraph' ? frontmatter.attrs?.frontmatter : undefined,
    ).toBe(true);
    expect(doc.blocks[1]?.type).toBe('paragraph');
    const unit = collectUnits(doc).find((candidate) => candidate.id === frontmatter?.id);
    expect(unit).toBeDefined();
    expect(unitSourceText(doc, unit!, 'en')).toBe(
      '---\nname: demo\ndescription: hello\n---\n\n',
    );
  });

  it('round-trips CRLF frontmatter byte for byte', () => {
    const source = [
      '---',
      'name: xvideo',
      'description: "Use for YouTube/Bilibili videos — local `xvideo` CLI (yt-dlp wrapper)."',
      '---',
      '',
      '## Transcript',
      '',
      '1. If the user did not specify a language, run `xvideo info <url>`.',
      '',
      '2. Get the cached path:',
      '',
    ].join('\r\n');
    const doc = markdownToDocument(source, { lang: 'en', secondaryLang: 'zh-CN' });
    expect(doc.meta.eol).toBe('crlf');
    expect(doc.blocks[0]?.type).toBe('paragraph');
    expect(doc.blocks.map((block) => block.type)).toContain('orderedList');
    expect(roundTrip(source)).toBe(source);
  });

  it('round-trips LF frontmatter byte for byte', () => {
    const source = '---\nname: demo\n---\n\n# Title\n\nBody\n';
    expect(roundTrip(source)).toBe(source);
  });

  it('keeps frontmatter verbatim when no blank line follows it', () => {
    const source = '---\nname: demo\n---\n# Title\n';
    expect(roundTrip(source)).toBe(source);
  });

  it('keeps all blank lines after frontmatter', () => {
    const source = '---\nname: demo\n---\n\n\nBody\n';
    expect(roundTrip(source)).toBe(source);
  });

  it('keeps whitespace-only lines after frontmatter', () => {
    const source = '---\nname: demo\n---\n  \nBody\n';
    expect(roundTrip(source)).toBe(source);

    const doc = markdownToDocument(source, { lang: 'en', secondaryLang: 'zh-CN' });
    expect(documentToMarkdown(doc, 'zh-CN')).toBe('---\nname: demo\n---\n  \n');
  });

  it('exports the blank line after translated frontmatter', () => {
    const source = [
      '---',
      'name: xvideo',
      'description: "Use for videos."',
      '---',
      '',
      '## Transcript',
      '',
    ].join('\n');
    const doc = markdownToDocument(source, { lang: 'en', secondaryLang: 'zh-CN' });
    const frontmatter = doc.blocks[0];
    expect(frontmatter?.type).toBe('paragraph');
    const prepared = buildPreparedRequest(doc, frontmatter?.id ?? '', 'en', 'zh-CN', 0);
    expect(prepared).not.toBeNull();
    const validation = validateUnitOutput(
      doc,
      prepared!,
      '---\nname: xvideo\ndescription: "用于视频。"\n---',
    );
    expect(validation.ok).toBe(true);
    const applied = applyValidatedTranslation(doc, prepared!, validation.value!);
    expect(documentToMarkdown(applied.model, 'zh-CN')).toBe(
      '---\nname: xvideo\ndescription: "用于视频。"\n---\n\n##\n',
    );
  });

  it('exports a frontmatter-only document without an extra line', () => {
    const source = '---\nname: demo\n---\n';
    expect(roundTrip(source)).toBe(source);
  });

  it('does not treat a thematic break in the body as frontmatter', () => {
    const source = '---\nname: demo\n---\n\nBefore\n\n---\n\nAfter\n';
    expect(roundTrip(source)).toBe(source);
  });

  it('leaves unterminated frontmatter to the Markdown parser', () => {
    const doc = markdownToDocument('---\nname: demo\nBody\n', { lang: 'en', secondaryLang: 'zh-CN' });
    expect(doc.meta).not.toHaveProperty('frontmatter');
    expect(doc.blocks[0]?.type).toBe('horizontalRule');
  });
});
