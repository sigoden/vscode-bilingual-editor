import * as vscode from 'vscode';
import { validateDocumentText } from '../document/migration';
import { Debouncer } from '../utils/debounce';
import { logError } from '../utils/log';
import { adaptEol, planPersistenceEdit, type Eol } from './persistenceText';

export interface PersistenceOptions {
  /** Called after a successful write with the text that was on disk before it. */
  onCommitted?: (previousText: string) => void;
  /** Called after every write attempt so the session can reconcile external edits. */
  onSettled?: (documentText: string) => void;
  /** Called when a write is rejected or cannot be completed safely. */
  onRejected?: (message: string) => void;
}

export type PersistenceFailureReason = 'invalid' | 'rejected' | 'mismatch' | 'closed';

export type PersistenceResult =
  | { ok: true }
  | { ok: false; reason: PersistenceFailureReason; message: string };

function persistenceFailure(reason: PersistenceFailureReason, message: string): PersistenceResult {
  return { ok: false, reason, message };
}

/**
 * The single writer for a document. Applies a minimal replacement, or a full
 * replacement for large changes, and coalesces rapid changes into one
 * workspace edit.
 *
 * All offsets are computed against `TextDocument.getText()`, which keeps the
 * document's end-of-line sequence, so a CRLF file is never edited with LF
 * offsets.
 */
export class Persistence {
  private readonly debouncer = new Debouncer(300, () => {
    void this.applyCurrent();
  });
  private lastApplied: string;
  private applyingText: string | undefined;
  private applying = false;
  private suspended = false;
  private tail: Promise<void> = Promise.resolve();

  constructor(
    private readonly document: vscode.TextDocument,
    private readonly getText: () => string,
    private readonly options: PersistenceOptions = {},
  ) {
    this.lastApplied = document.getText();
  }

  get isApplying(): boolean {
    return this.applying;
  }

  /** Records text adopted from an external change so the next diff is based on it. */
  acceptExternalText(text: string): void {
    this.lastApplied = text;
  }

  /** Stops all writes, for example while an external edit is invalid JSON. */
  setSuspended(suspended: boolean): void {
    this.suspended = suspended;
    if (suspended) {
      this.debouncer.cancel();
    }
  }

  isOwnChange(text: string): boolean {
    return text === this.lastApplied || (this.applying && this.applyingText === text);
  }

  schedule(): void {
    if (this.suspended) {
      return;
    }
    this.debouncer.schedule();
  }

  async flush(): Promise<void> {
    if (this.suspended) {
      return;
    }
    // Apply once: a pending debounce is cancelled, not executed separately.
    this.debouncer.consume();
    await this.applyCurrent();
  }

  async forceApply(text: string, options: { record?: boolean } = {}): Promise<PersistenceResult> {
    this.debouncer.cancel();
    const next = adaptEol(text, this.eol());
    return this.enqueueWrite(async () => {
      const current = this.document.getText();
      if (current === next) {
        this.lastApplied = next;
        this.options.onSettled?.(current);
        return { ok: true } as const;
      }
      return this.writeDocument(next, current, options.record ?? false);
    });
  }

  dispose(): void {
    this.debouncer.dispose();
  }

  private applyCurrent(): Promise<PersistenceResult> {
    return this.enqueueWrite(async () => {
      if (this.suspended) {
        return { ok: true } as const;
      }
      const next = this.targetText();
      const current = this.document.getText();
      if (next === current) {
        this.lastApplied = current;
        return { ok: true } as const;
      }
      return this.writeDocument(next, current, true);
    });
  }

  private enqueueWrite<T>(task: () => Promise<T>): Promise<T> {
    const next = this.tail.then(task, task);
    this.tail = next.then(
      () => undefined,
      () => undefined,
    );
    return next;
  }

  private eol(): Eol {
    return this.document.eol === vscode.EndOfLine.CRLF ? '\r\n' : '\n';
  }

  private targetText(): string {
    return adaptEol(this.getText(), this.eol());
  }

  private async applyEditRange(start: number, end: number, replacement: string): Promise<boolean> {
    if (this.document.isClosed) {
      return false;
    }
    const workspaceEdit = new vscode.WorkspaceEdit();
    workspaceEdit.replace(
      this.document.uri,
      new vscode.Range(this.document.positionAt(start), this.document.positionAt(end)),
      replacement,
    );
    return vscode.workspace.applyEdit(workspaceEdit);
  }

  private async writeDocument(
    next: string,
    current: string,
    record: boolean,
  ): Promise<PersistenceResult> {
    const validation = validateDocumentText(next);
    if (!validation.ok) {
      logError(`Refusing to persist a bilingual document that failed validation: ${validation.error}`);
      this.options.onRejected?.(validation.error);
      return persistenceFailure('invalid', validation.error);
    }
    const edit = planPersistenceEdit(current, next);
    if (!edit) {
      return { ok: true };
    }
    if (this.document.isClosed) {
      logError('Refusing to persist a bilingual document whose editor was closed.');
      this.options.onRejected?.('The document editor was closed.');
      return persistenceFailure('closed', 'The document editor was closed.');
    }

    this.applying = true;
    this.applyingText = next;
    try {
      const applied = await this.applyEditRange(edit.start, edit.end, edit.replacement);
      if (!applied) {
        logError('Workspace edit was rejected while persisting a bilingual document.');
        this.options.onRejected?.('The workspace edit was rejected.');
        return persistenceFailure('rejected', 'The workspace edit was rejected.');
      }
      let actual = this.document.getText();
      if (actual !== next) {
        logError(
          'Persisted text did not match the expected bilingual document text; retrying with a full replacement.',
          `expected=${next.length}, actual=${actual.length}, current=${current.length}`,
        );
        const retried = await this.applyEditRange(0, actual.length, next);
        actual = this.document.getText();
        if (!retried) {
          this.lastApplied = actual;
          logError('Full replacement was rejected after a mismatched persistence edit.');
          this.options.onRejected?.('The workspace edit was rejected.');
          return persistenceFailure('rejected', 'The workspace edit was rejected.');
        }
      }
      this.lastApplied = actual;
      if (actual !== next) {
        logError(
          'Persisted text still did not match after retrying.',
          `expected=${next.length}, actual=${actual.length}, current=${current.length}`,
        );
        this.options.onRejected?.('The document text did not match the edited model.');
        return persistenceFailure('mismatch', 'The document text did not match the edited model.');
      }
      if (record && current.trim().length > 0) {
        this.options.onCommitted?.(current);
      }
      return { ok: true };
    } catch (error) {
      logError('Failed to persist bilingual document.', error);
      this.options.onRejected?.('Writing the document failed.');
      return persistenceFailure('rejected', 'Writing the document failed.');
    } finally {
      this.applying = false;
      this.applyingText = undefined;
      this.options.onSettled?.(this.document.getText());
    }
  }
}
