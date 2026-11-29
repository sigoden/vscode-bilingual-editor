import * as vscode from 'vscode';
import { Debouncer } from '../utils/debounce';
import { changedSpanRatio, minimalEdit } from '../utils/diff';
import { logError } from '../utils/log';

/**
 * The single writer for a document. Applies the smallest possible replacement
 * and coalesces rapid changes into one workspace edit.
 */
export class Persistence {
  private readonly debouncer = new Debouncer(300, () => this.applyCurrent());
  private lastApplied: string;
  private applyingText: string | undefined;
  private applying = false;
  private pendingApply = false;
  private inFlight: Promise<void> | null = null;
  private suspended = false;

  constructor(
    private readonly document: vscode.TextDocument,
    private readonly getText: () => string,
  ) {
    this.lastApplied = document.getText();
  }

  get lastAppliedText(): string {
    return this.lastApplied;
  }

  /** Records text adopted from an external change so the next diff is based on it. */
  acceptExternalText(text: string): void {
    if (!this.applying) {
      this.lastApplied = text;
    }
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
    if (this.inFlight) {
      await this.inFlight;
    }
    await this.debouncer.flush();
    await this.applyCurrent();
  }

  private async applyCurrent(): Promise<void> {
    if (this.suspended) {
      return;
    }
    if (this.applying) {
      this.pendingApply = true;
      return;
    }
    const next = this.getText();
    if (next === this.lastApplied) {
      return;
    }
    await this.apply(next);
  }

  async forceApply(text: string): Promise<void> {
    if (this.inFlight) {
      await this.inFlight;
    }
    await this.apply(text, true);
  }

  dispose(): void {
    this.debouncer.dispose();
  }

  private async apply(next: string, force = false): Promise<void> {
    const operation = this.doApply(next, force);
    this.inFlight = operation;
    try {
      await operation;
    } finally {
      this.inFlight = null;
      if (this.pendingApply) {
        this.pendingApply = false;
        void this.applyCurrent();
      }
    }
  }

  private async doApply(next: string, force = false): Promise<void> {
    if (!force && next === this.lastApplied) {
      return;
    }
    const current = force ? this.document.getText() : this.lastApplied;
    if (current === next) {
      this.lastApplied = next;
      return;
    }
    const edit = minimalEdit(current, next);
    if (!edit) {
      return;
    }
    const ratio = changedSpanRatio(edit, current.length);
    const range =
      ratio > 0.6
        ? new vscode.Range(
            this.document.positionAt(0),
            this.document.positionAt(current.length),
          )
        : new vscode.Range(
            this.document.positionAt(edit.start),
            this.document.positionAt(edit.end),
          );
    const replacement = ratio > 0.6 ? next : edit.text;

    this.applying = true;
    this.applyingText = next;
    try {
      const workspaceEdit = new vscode.WorkspaceEdit();
      workspaceEdit.replace(this.document.uri, range, replacement);
      const applied = await vscode.workspace.applyEdit(workspaceEdit);
      if (applied) {
        this.lastApplied = next;
      } else {
        logError('Workspace edit was rejected while persisting a bilingual document.');
      }
    } catch (error) {
      logError('Failed to persist bilingual document.', error);
    } finally {
      this.applying = false;
      this.applyingText = undefined;
    }
  }
}
