import { describe, expect, it } from 'vitest';
import { createBlockId, ensureUniqueIds } from '../../src/document/ids';
import { checkInvariants } from '../../src/document/invariants';
import { deriveImageStatus, deriveStatus } from '../../src/document/status';
import type { ImageBlock } from '../../src/document/model';
import {
  migrate,
  parseText,
  createStarterDocument,
  UnsupportedVersionError,
  validateDocumentText,
} from '../../src/document/migration';
import { serializeDocument } from '../../src/document/serialize';
import { documentWith, codeBlock, heading, paragraph, slot, text, textSlot } from '../factories';

describe('ids', () => {
  it('creates 12 character base64url ids and they are unique', () => {
    const ids = new Set(Array.from({ length: 500 }, () => createBlockId()));
    expect(ids.size).toBe(500);
    for (const id of ids) {
      expect(id).toMatch(/^b_[A-Za-z0-9_-]{12}$/);
    }
  });

  it('deduplicates keeping the first occurrence', () => {
    const blocks = [paragraph('same', { en: slot('a') }), paragraph('same', { en: slot('b') })];
    const result = ensureUniqueIds(blocks);
    expect(result.changed).toBe(true);
    expect(blocks[0]?.id).toBe('same');
    expect(blocks[1]?.id).not.toBe('same');
  });
});

describe('serialization', () => {
  it('is deterministic and round trips', () => {
    const doc = documentWith([
      paragraph('b_one', {
        'zh-CN': slot('你好', { origin: 'ai', derivedFrom: { lang: 'en', revision: 1 } }),
        en: slot('Hello'),
      }),
    ]);
    const first = serializeDocument(doc);
    const second = serializeDocument(JSON.parse(first) as typeof doc);
    expect(first).toBe(second);
    const parsed = parseText(first);
    expect(parsed.blocks[0]).toMatchObject({ id: 'b_one', type: 'paragraph' });
    expect(parsed.blocks[0]?.type === 'paragraph' && parsed.blocks[0].langs.en?.content).toEqual(text('Hello'));
    expect(serializeDocument(parsed)).toBe(first);
  });

  it('round trips the optional source Markdown path with fixed key order', () => {
    const doc = documentWith([paragraph('b_one', { en: slot('Hello') })]);
    doc.meta.sourceMarkdownPath = 'docs/source.md';
    const text = serializeDocument(doc);
    expect(text.indexOf('"sourceMarkdownPath"')).toBeLessThan(text.indexOf('"createdAt"'));
    const parsed = parseText(text);
    expect(parsed.meta.sourceMarkdownPath).toBe('docs/source.md');
    expect(serializeDocument(parsed)).toBe(text);
    expect(serializeDocument(documentWith([paragraph('b_one', { en: slot('Hello') })]))).not.toContain(
      'sourceMarkdownPath',
    );
  });

  it('round trips leading and trailing whitespace with fixed key order', () => {
    const doc = documentWith([paragraph('b_one', { en: slot('Hello') })]);
    doc.meta.leadingWhitespace = '\n\n';
    doc.meta.eofWhitespace = '\n  \n';
    const text = serializeDocument(doc);
    expect(text.indexOf('"leadingWhitespace"')).toBeLessThan(text.indexOf('"eofWhitespace"'));
    expect(text.indexOf('"eofWhitespace"')).toBeLessThan(text.indexOf('"createdAt"'));
    const parsed = parseText(text);
    expect(parsed.meta.leadingWhitespace).toBe('\n\n');
    expect(parsed.meta.eofWhitespace).toBe('\n  \n');
    expect(serializeDocument(parsed)).toBe(text);
    expect(
      serializeDocument(documentWith([paragraph('b_one', { en: slot('Hello') })])),
    ).not.toContain('leadingWhitespace');
  });

  it('round trips an empty trailing whitespace value', () => {
    const doc = documentWith([paragraph('b_one', { en: slot('Hello') })]);
    doc.meta.eofWhitespace = '';
    const text = serializeDocument(doc);
    expect(text).toContain('"eofWhitespace": ""');
    const parsed = parseText(text);
    expect(parsed.meta.eofWhitespace).toBe('');
    expect(serializeDocument(parsed)).toBe(text);
  });

  it('orders language keys alphabetically', () => {
    const doc = documentWith([
      paragraph('b_one', {
        'zh-CN': slot('你好', { origin: 'ai', derivedFrom: { lang: 'en', revision: 1 } }),
        en: slot('Hello'),
      }),
    ]);
    const value = serializeDocument(doc);
    expect(value.indexOf('"en"')).toBeLessThan(value.indexOf('"zh-CN"'));
  });
});

describe('migration', () => {
  it('rejects newer versions', () => {
    expect(() => migrate({ version: 2, meta: {}, blocks: [] })).toThrow(UnsupportedVersionError);
  });

  it('turns unknown block types into raw blocks', () => {
    const raw = {
      version: 1,
      meta: {
        title: 'x',
        primaryLang: 'en',
        secondaryLang: 'zh-CN',
        createdAt: 'a',
        updatedAt: 'b',
      },
      blocks: [{ id: 'b_x', type: 'futureNode', payload: { hello: 'world' } }],
    };
    const parsed = migrate(raw);
    expect(parsed.blocks[0]?.type).toBe('raw');
    if (parsed.blocks[0]?.type === 'raw') {
      expect(parsed.blocks[0].attrs.source).toContain('futureNode');
    }
  });

  it('drops the legacy meta title on load', () => {
    const raw = {
      version: 1,
      meta: {
        title: 'Legacy',
        primaryLang: 'en',
        secondaryLang: 'zh-CN',
        createdAt: 'a',
        updatedAt: 'b',
      },
      blocks: [],
    };
    const parsed = migrate(raw);
    expect(parsed.meta).not.toHaveProperty('title');
    expect(serializeDocument(parsed)).not.toContain('"title"');
  });

  it('rejects documents whose two languages are the same', () => {
    const doc = createStarterDocument('en', 'en');
    expect(() => migrate(doc)).toThrow(/must differ/i);
  });

  it('adds a starter paragraph to otherwise empty documents', () => {
    const doc = createStarterDocument('en', 'zh-CN');
    const parsed = migrate({ ...doc, blocks: [] });
    expect(parsed.blocks).toHaveLength(1);
    expect(parsed.blocks[0]?.type).toBe('paragraph');
  });
});

describe('write validation', () => {
  it('accepts a serialized valid document', () => {
    const doc = documentWith([paragraph('b_one', { en: slot('hi') })]);
    expect(validateDocumentText(serializeDocument(doc))).toEqual({ ok: true });
  });

  it('rejects text that is not JSON', () => {
    const result = validateDocumentText('{ not json');
    expect(result.ok).toBe(false);
  });

  it('accepts code blocks without a language and keeps the attrs key', () => {
    const doc = documentWith([codeBlock('b_code', { en: textSlot('const a = 1;') })]);
    const serialized = serializeDocument(doc);
    expect(serialized).toContain('"attrs": {}');
    expect(serialized).toContain('"langs"');
    expect(validateDocumentText(serialized)).toEqual({ ok: true });

    const parsed = parseText(serialized);
    expect(parsed.blocks[0]).toMatchObject({
      type: 'codeBlock',
      attrs: {},
      langs: { en: { text: 'const a = 1;' } },
    });

    const legacy = JSON.parse(serialized) as { blocks: Array<Record<string, unknown>> };
    delete legacy.blocks[0]!.attrs;
    const migrated = parseText(JSON.stringify(legacy));
    expect(migrated.blocks[0]).toMatchObject({ type: 'codeBlock', attrs: {} });
  });

  it('rejects the legacy code block text field', () => {
    const doc = documentWith([codeBlock('b_code', { en: textSlot('const a = 1;') })]);
    const legacy = JSON.parse(serializeDocument(doc)) as { blocks: Array<Record<string, unknown>> };
    delete legacy.blocks[0]!.langs;
    legacy.blocks[0]!.text = 'const a = 1;';
    expect(validateDocumentText(JSON.stringify(legacy)).ok).toBe(false);
  });

  it('rejects schema and invariant violations without repairing them', () => {
    const badHeading = documentWith([heading('b_head', 0, { en: slot('title') })]);
    expect(validateDocumentText(serializeDocument(badHeading)).ok).toBe(false);

    const raggedTable = documentWith([
      {
        id: 'b_table',
        type: 'table',
        children: [
          {
            id: 'b_row_one',
            type: 'tableRow',
            children: [
              { id: 'b_cell_one', type: 'tableCell', langs: { en: slot('a') } },
              { id: 'b_cell_two', type: 'tableCell', langs: { en: slot('b') } },
            ],
          },
          {
            id: 'b_row_two',
            type: 'tableRow',
            children: [{ id: 'b_cell_three', type: 'tableCell', langs: { en: slot('c') } }],
          },
        ],
      },
    ]);
    expect(validateDocumentText(serializeDocument(raggedTable)).ok).toBe(false);
  });
});

describe('invariants', () => {
  it('accepts a valid document', () => {
    const doc = documentWith([paragraph('b_one', { en: slot('hi') })]);
    expect(checkInvariants(doc)).toEqual([]);
  });

  it('rejects invalid nesting and duplicate ids', () => {
    const doc = documentWith([
      paragraph('b_same', { en: slot('a') }),
      {
        id: 'b_list',
        type: 'bulletList',
        children: [
          { id: 'b_same', type: 'tableRow', children: [] },
        ],
      },
    ]);
    const issues = checkInvariants(doc);
    expect(issues.some((issue) => issue.code === 'duplicate-id')).toBe(true);
    expect(issues.some((issue) => issue.code === 'invalid-child')).toBe(true);
  });
});

describe('status', () => {
  it('derives empty when both sides are empty', () => {
    const leaf = paragraph('b_one', { en: { content: [], revision: 1, origin: 'user', derivedFrom: null } });
    expect(deriveStatus(leaf, 'en', 'zh-CN')).toBe('empty');
  });

  it('derives empty when the target side has no content', () => {
    const leaf = paragraph('b_one', { en: slot('Hello', { origin: 'import' }) });
    expect(deriveStatus(leaf, 'en', 'zh-CN')).toBe('empty');
  });

  it('derives empty when the source side has no content', () => {
    const leaf = paragraph('b_one', { 'zh-CN': slot('你好', { origin: 'user' }) });
    expect(deriveStatus(leaf, 'en', 'zh-CN')).toBe('empty');
  });

  it('derives synced when a target slot links to the current source revision', () => {
    const leaf = paragraph('b_one', {
      en: slot('Hello', { origin: 'user' }),
      'zh-CN': slot('你好', { origin: 'ai', derivedFrom: { lang: 'en', revision: 1 } }),
    });
    expect(deriveStatus(leaf, 'en', 'zh-CN')).toBe('synced');
  });

  it('derives manual when a user edit made a link stale', () => {
    const leaf = paragraph('b_one', {
      en: slot('Hello again', { revision: 2, origin: 'user' }),
      'zh-CN': slot('你好', { origin: 'ai', derivedFrom: { lang: 'en', revision: 1 } }),
    });
    expect(deriveStatus(leaf, 'en', 'zh-CN')).toBe('manual');
  });

  it('derives outdated for a stale derived target without manual edits', () => {
    const leaf = paragraph('b_one', {
      en: slot('Hello', { revision: 2, origin: 'import' }),
      'zh-CN': slot('你好', { origin: 'ai', derivedFrom: { lang: 'en', revision: 1 } }),
    });
    expect(deriveStatus(leaf, 'en', 'zh-CN')).toBe('outdated');
  });

  it('overlays runtime state first', () => {
    const leaf = paragraph('b_one', { en: slot('Hello') });
    expect(deriveStatus(leaf, 'en', 'zh-CN', { status: 'error', error: 'timeout' })).toBe('error');
    expect(deriveStatus(leaf, 'en', 'zh-CN', { status: 'translating' })).toBe('translating');
    expect(deriveStatus(leaf, 'en', 'zh-CN', { status: 'pending' })).toBe('pending');
  });

  it('derives image status from alt slots', () => {
    const image: ImageBlock = {
      id: 'b_image',
      type: 'image',
      attrs: { src: 'pixel.png' },
      alt: { en: { text: 'Diagram', revision: 1, origin: 'import', derivedFrom: null } },
    };
    expect(deriveImageStatus(image, 'en', 'zh-CN')).toBe('empty');

    image.alt['zh-CN'] = {
      text: '图',
      revision: 1,
      origin: 'ai',
      derivedFrom: { lang: 'en', revision: 1 },
    };
    expect(deriveImageStatus(image, 'en', 'zh-CN')).toBe('synced');

    image.alt['zh-CN'] = {
      text: '图',
      revision: 1,
      origin: 'ai',
      derivedFrom: { lang: 'en', revision: 0 },
    };
    expect(deriveImageStatus(image, 'en', 'zh-CN')).toBe('outdated');
  });
});
