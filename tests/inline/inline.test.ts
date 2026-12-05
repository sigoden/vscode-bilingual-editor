import { describe, expect, it } from 'vitest';
import type { InlineNode } from '../../src/document/model';
import { inlineToMarkdown } from '../../src/document/inline/toMarkdown';
import { fromMarkdownInline } from '../../src/document/inline/fromMarkdown';
import { validateInlineTranslation } from '../../src/document/inline/validate';

const nodes: InlineNode[] = [
  { type: 'text', text: 'Hello ' },
  { type: 'text', text: 'bold', marks: [{ type: 'bold' }] },
  { type: 'text', text: ' and ' },
  { type: 'text', text: 'code', marks: [{ type: 'code' }] },
  { type: 'text', text: ' and ' },
  {
    type: 'text',
    text: 'link',
    marks: [{ type: 'bold' }, { type: 'link', attrs: { href: 'https://example.com', title: 'Example' } }],
  },
  { type: 'hardBreak' },
  { type: 'text', text: 'after break' },
];

describe('inline markdown', () => {
  it('round trips supported marks', () => {
    const markdown = inlineToMarkdown(nodes);
    const parsed = fromMarkdownInline(markdown);
    expect(parsed).toContainEqual({ type: 'text', text: 'bold', marks: [{ type: 'bold' }] });
    expect(parsed).toContainEqual({ type: 'text', text: 'code', marks: [{ type: 'code' }] });
    expect(parsed).toContainEqual({ type: 'hardBreak' });
    const link = parsed.find((node) => node.type === 'text' && node.text === 'link');
    expect(link?.type === 'text' ? link.marks : []).toContainEqual({
      type: 'link',
      attrs: { href: 'https://example.com', title: 'Example' },
    });
    expect(inlineToMarkdown(parsed)).toBe(markdown);
  });

  it('keeps inline images and code spans', () => {
    const parsed = fromMarkdownInline('Use `a|b` and ![alt](x.png "t")');
    expect(parsed).toContainEqual({ type: 'text', text: 'a|b', marks: [{ type: 'code' }] });
    expect(parsed).toContainEqual({ type: 'inlineImage', attrs: { src: 'x.png', alt: 'alt', title: 't' } });
  });

  it('validates structure and rejects changed links', () => {
    const source: InlineNode[] = [
      { type: 'text', text: 'Read ' },
      { type: 'text', text: 'this', marks: [{ type: 'link', attrs: { href: 'https://a' } }] },
    ];
    expect(validateInlineTranslation(source, 'Lisez [ceci](https://a)').ok).toBe(true);
    const mismatch = validateInlineTranslation(source, 'Lisez [ceci](https://b)');
    expect(mismatch.ok).toBe(false);
    expect(mismatch.reason).toBe('link-mismatch');
  });

  it('rejects empty, fenced and oversized output', () => {
    const source: InlineNode[] = [{ type: 'text', text: 'Hello world' }];
    expect(validateInlineTranslation(source, '').ok).toBe(false);
    expect(validateInlineTranslation(source, '```\nHallo\n```').ok).toBe(false);
    expect(validateInlineTranslation(source, 'x'.repeat(500)).ok).toBe(false);
  });

  it('does not apply length heuristics to very short labels', () => {
    expect(validateInlineTranslation([{ type: 'text', text: 'Hi' }], '[zh-CN] «Hi»').ok).toBe(true);
  });

  it('accepts terse translations of short labels', () => {
    expect(validateInlineTranslation([{ type: 'text', text: 'Description' }], '描述').ok).toBe(true);
    expect(validateInlineTranslation([{ type: 'text', text: 'Limitations' }], '限制').ok).toBe(true);
    expect(validateInlineTranslation([{ type: 'text', text: 'Translation behavior' }], '翻译行为').ok).toBe(
      true,
    );
  });

  it('accepts a natural CJK-to-Latin translation beyond the old 4x ratio', () => {
    const source: InlineNode[] = [{ type: 'text', text: '顺序执行，不并发，避免限流和资源竞争。' }];
    const output =
      'Execute sequentially without concurrency to avoid rate limiting and resource contention.';
    expect(validateInlineTranslation(source, output).ok).toBe(true);
  });

  it('still rejects degenerate output for longer text', () => {
    const source: InlineNode[] = [
      { type: 'text', text: 'Round-trip guarantees are documented below in this section.' },
    ];
    expect(validateInlineTranslation(source, '好').reason).toBe('too-short');
    expect(validateInlineTranslation(source, 'good').reason).toBe('too-short');
  });
});
