import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { markdownToDocument } from '../../src/document/markdown/import';
import { documentToMarkdown } from '../../src/document/markdown/export';
import { serializeDocument } from '../../src/document/serialize';
import { parseText } from '../../src/document/migration';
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
});

describe('markdown export', () => {
  const doc = markdownToDocument(markdown, { lang: 'en', now: '2026-01-01T00:00:00.000Z' });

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
    expect(empty).toContain('Raw HTML block');
    expect(empty.trim().length).toBeLessThan(markdown.length);
  });
});

describe('json round trip', () => {
  it('model -> json -> model is exact', () => {
    const doc = markdownToDocument(markdown, { lang: 'en' });
    const json = serializeDocument(doc);
    const parsed = parseText(json);
    expect(serializeDocument(parsed)).toBe(json);
  });
});
