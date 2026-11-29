import { describe, expect, it } from 'vitest';
import type { BilingualDocument } from '../../src/document/model';
import { serializeDocument } from '../../src/document/serialize';
import { adaptEol, planPersistenceEdit } from '../../src/editor/persistenceText';
import { documentWith, paragraph, slot } from '../factories';
import { FakeDocument } from '../helpers/fakeDocument';

function writeDocument(doc: FakeDocument, model: BilingualDocument): void {
  const next = adaptEol(serializeDocument(model), doc.eolText);
  const edit = planPersistenceEdit(doc.getText(), next);
  if (!edit) {
    return;
  }
  doc.applyReplace(edit.start, edit.end, edit.replacement);
}

function textAt(doc: FakeDocument, index: number): string {
  const parsed = JSON.parse(doc.getText()) as BilingualDocument;
  const block = parsed.blocks[index];
  if (!block || block.type !== 'paragraph') {
    return '';
  }
  return block.langs.en?.content.map((node) => (node.type === 'text' ? node.text : '')).join('') ?? '';
}

function documentWithParagraphs(first: string, second: string, third: string): BilingualDocument {
  return documentWith([
    paragraph('b_one', { en: slot(first) }),
    paragraph('b_two', { en: slot(second) }),
    paragraph('b_three', { en: slot(third) }),
  ]);
}

describe('persistence text', () => {
  it('adapts line breaks to the document eol idempotently', () => {
    const lf = 'a\nb\n';
    expect(adaptEol(lf, '\r\n')).toBe('a\r\nb\r\n');
    expect(adaptEol(adaptEol(lf, '\r\n'), '\r\n')).toBe('a\r\nb\r\n');
    expect(adaptEol('a\r\nb\r\n', '\n')).toBe('a\nb\n');
  });

  it('replaces the whole document for a large change and a span for a small one', () => {
    const current = '{"a": 1}\n';
    const full = planPersistenceEdit(current, '[1, 2, 3]\n');
    expect(full).toMatchObject({ start: 0, end: current.length, full: true });

    const longCurrent = `${'x'.repeat(200)}\n`;
    const longNext = `${'x'.repeat(199)}y\n`;
    expect(planPersistenceEdit(longCurrent, longNext)).toMatchObject({ full: false });

    expect(planPersistenceEdit(longCurrent, longCurrent)).toBeNull();
  });

  it('keeps a CRLF document valid across consecutive writes', () => {
    const doc = new FakeDocument(adaptEol(serializeDocument(documentWithParagraphs('One', 'Two', 'Three')), '\r\n'));

    writeDocument(doc, documentWithParagraphs('One!', 'Two', 'Three'));
    expect(textAt(doc, 0)).toBe('One!');

    writeDocument(doc, documentWithParagraphs('One!', 'Two', 'Three!'));
    expect(textAt(doc, 0)).toBe('One!');
    expect(textAt(doc, 2)).toBe('Three!');

    writeDocument(doc, documentWithParagraphs('One!', 'Two, edited', 'Three!'));
    expect(textAt(doc, 0)).toBe('One!');
    expect(textAt(doc, 1)).toBe('Two, edited');
    expect(textAt(doc, 2)).toBe('Three!');
    expect(() => JSON.parse(doc.getText())).not.toThrow();
    expect(doc.getText().includes('\r\n')).toBe(true);
  });

  it('keeps an LF document valid across consecutive writes', () => {
    const doc = new FakeDocument(serializeDocument(documentWithParagraphs('One', 'Two', 'Three')));

    writeDocument(doc, documentWithParagraphs('One!', 'Two', 'Three'));
    writeDocument(doc, documentWithParagraphs('One!', 'Two', 'Three!'));
    writeDocument(doc, documentWithParagraphs('One!', 'Two, edited', 'Three!'));

    expect(textAt(doc, 1)).toBe('Two, edited');
    expect(() => JSON.parse(doc.getText())).not.toThrow();
    expect(doc.getText().includes('\r\n')).toBe(false);
  });
});
