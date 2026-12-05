import { beforeEach, describe, expect, it, vi } from 'vitest';
import type * as vscode from 'vscode';
import type { BilingualDocument } from '../../src/document/model';
import { serializeDocument } from '../../src/document/serialize';
import { Persistence } from '../../src/editor/persistence';
import { documentWith, paragraph, slot } from '../factories';
import { FakeDocument, type FakePosition } from '../helpers/fakeDocument';

const state = vi.hoisted(() => ({
  document: undefined as FakeDocument | undefined,
  applyCalls: 0,
  skipFirstApply: false,
  neverApply: false,
}));

vi.mock('vscode', () => {
  class Range {
    constructor(
      public start: FakePosition,
      public end: FakePosition,
    ) {}
  }
  class WorkspaceEdit {
    edit: { range: Range; text: string } | undefined;

    replace(_uri: unknown, range: Range, text: string): void {
      this.edit = { range, text };
    }
  }
  return {
    EndOfLine: { LF: 1, CRLF: 2 },
    Range,
    WorkspaceEdit,
    window: {
      createOutputChannel: () => ({
        appendLine: () => undefined,
        show: () => undefined,
        dispose: () => undefined,
      }),
    },
    workspace: {
      applyEdit: async (edit: WorkspaceEdit): Promise<boolean> => {
        state.applyCalls += 1;
        if (state.neverApply || (state.skipFirstApply && state.applyCalls === 1)) {
          return true;
        }
        const document = state.document;
        if (!document || !edit.edit) {
          return false;
        }
        const start = document.offsetAt(edit.edit.range.start);
        const end = document.offsetAt(edit.edit.range.end);
        document.applyReplace(start, end, edit.edit.text);
        return true;
      },
    },
  };
});

function modelWith(first: string, second: string, third: string): BilingualDocument {
  return documentWith([
    paragraph('b_one', { en: slot(first) }),
    paragraph('b_two', { en: slot(second) }),
    paragraph('b_three', { en: slot(third) }),
  ]);
}

function paragraphText(document: FakeDocument, index: number): string {
  const parsed = JSON.parse(document.getText()) as BilingualDocument;
  const block = parsed.blocks[index];
  if (!block || block.type !== 'paragraph') {
    return '';
  }
  return block.langs.en?.content.map((node) => (node.type === 'text' ? node.text : '')).join('') ?? '';
}

function createPersistence(document: FakeDocument, initial: BilingualDocument) {
  let model = initial;
  const committed: string[] = [];
  const persistence = new Persistence(document as unknown as vscode.TextDocument, () => serializeDocument(model), {
    onCommitted: (text) => committed.push(text),
  });
  return {
    persistence,
    committed,
    setModel(next: BilingualDocument) {
      model = next;
    },
  };
}

describe('persistence', () => {
  beforeEach(() => {
    state.applyCalls = 0;
    state.skipFirstApply = false;
    state.neverApply = false;
  });

  it('keeps a CRLF document valid across debounced writes', async () => {
    const initial = modelWith('One', 'Two', 'Three');
    const document = new FakeDocument(serializeDocument(initial).replace(/\n/g, '\r\n'));
    state.document = document;
    const { persistence, committed, setModel } = createPersistence(document, initial);

    setModel(modelWith('One!', 'Two', 'Three'));
    persistence.schedule();
    await persistence.flush();
    expect(paragraphText(document, 0)).toBe('One!');
    expect(committed).toHaveLength(1);

    setModel(modelWith('One!', 'Two', 'Three!'));
    persistence.schedule();
    await persistence.flush();
    expect(paragraphText(document, 2)).toBe('Three!');

    setModel(modelWith('One!', 'Two, edited', 'Three!'));
    persistence.schedule();
    await persistence.flush();
    expect(paragraphText(document, 0)).toBe('One!');
    expect(paragraphText(document, 1)).toBe('Two, edited');
    expect(paragraphText(document, 2)).toBe('Three!');
    expect(document.getText().includes('\r\n')).toBe(true);
    expect(() => JSON.parse(document.getText())).not.toThrow();
    expect(persistence.isOwnChange(document.getText())).toBe(true);
    expect(committed).toHaveLength(3);
    persistence.dispose();
  });

  it('never writes an invalid model over a valid document', async () => {
    const initial = modelWith('One', 'Two', 'Three');
    const document = new FakeDocument(serializeDocument(initial));
    state.document = document;
    const original = document.getText();
    const rejected: string[] = [];
    let model = initial;
    const persistence = new Persistence(
      document as unknown as vscode.TextDocument,
      () => serializeDocument(model),
      { onRejected: (message) => rejected.push(message) },
    );

    model = documentWith([
      paragraph('b_one', { en: slot('One') }),
      paragraph('b_one', { en: slot('Two') }),
    ]);
    persistence.schedule();
    await persistence.flush();

    expect(rejected).toHaveLength(1);
    expect(document.getText()).toBe(original);
    persistence.dispose();
  });

  it('suspends writes until the document is valid again', async () => {
    const initial = modelWith('One', 'Two', 'Three');
    const document = new FakeDocument(serializeDocument(initial));
    state.document = document;
    const original = document.getText();
    let model = initial;
    const persistence = new Persistence(document as unknown as vscode.TextDocument, () =>
      serializeDocument(model),
    );

    persistence.setSuspended(true);
    model = modelWith('One!', 'Two', 'Three');
    persistence.schedule();
    await persistence.flush();
    expect(document.getText()).toBe(original);

    persistence.setSuspended(false);
    persistence.schedule();
    await persistence.flush();
    expect(paragraphText(document, 0)).toBe('One!');
    persistence.dispose();
  });

  it('restores a forced snapshot without recording history', async () => {
    const initial = modelWith('One', 'Two', 'Three');
    const document = new FakeDocument(serializeDocument(initial).replace(/\n/g, '\r\n'));
    state.document = document;
    const { persistence, committed, setModel } = createPersistence(document, initial);

    const edited = modelWith('One!', 'Two', 'Three');
    setModel(edited);
    persistence.schedule();
    await persistence.flush();

    await persistence.forceApply(serializeDocument(initial));
    expect(paragraphText(document, 0)).toBe('One');
    expect(document.getText().includes('\r\n')).toBe(true);
    expect(committed).toHaveLength(1);
    persistence.dispose();
  });

  it('retries with a full replacement when the first edit does not stick', async () => {
    const initial = modelWith('One', 'Two', 'Three');
    const document = new FakeDocument(serializeDocument(initial));
    state.document = document;
    state.skipFirstApply = true;
    const persistence = new Persistence(
      document as unknown as vscode.TextDocument,
      () => serializeDocument(initial),
    );

    const result = await persistence.forceApply(
      serializeDocument(modelWith('One!', 'Two', 'Three')),
    );

    expect(result).toEqual({ ok: true });
    expect(state.applyCalls).toBe(2);
    expect(paragraphText(document, 0)).toBe('One!');
    persistence.dispose();
  });

  it('reports a mismatch when applyEdit succeeds without changing the document', async () => {
    const initial = modelWith('One', 'Two', 'Three');
    const document = new FakeDocument(serializeDocument(initial));
    state.document = document;
    state.neverApply = true;
    const original = document.getText();
    const rejected: string[] = [];
    const persistence = new Persistence(
      document as unknown as vscode.TextDocument,
      () => serializeDocument(initial),
      { onRejected: (message) => rejected.push(message) },
    );

    const result = await persistence.forceApply(
      serializeDocument(modelWith('One!', 'Two', 'Three')),
    );

    expect(result).toMatchObject({ ok: false, reason: 'mismatch' });
    expect(rejected).toContain('The document text did not match the edited model.');
    expect(document.getText()).toBe(original);
    persistence.dispose();
  });

  it('refuses to write through a closed document', async () => {
    const initial = modelWith('One', 'Two', 'Three');
    const document = new FakeDocument(serializeDocument(initial));
    document.isClosed = true;
    state.document = document;
    const rejected: string[] = [];
    const persistence = new Persistence(
      document as unknown as vscode.TextDocument,
      () => serializeDocument(initial),
      { onRejected: (message) => rejected.push(message) },
    );

    const result = await persistence.forceApply(
      serializeDocument(modelWith('One!', 'Two', 'Three')),
    );

    expect(result).toMatchObject({ ok: false, reason: 'closed' });
    expect(rejected).toContain('The document editor was closed.');
    persistence.dispose();
  });
});
