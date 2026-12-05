import * as vscode from 'vscode';
import { DocumentSession } from './documentSession';
import { logError, logInfo } from '../utils/log';

export interface PendingMarkdownSync {
  sourceUri: vscode.Uri;
}

export type ImportOnOpenAction = 'prompt' | 'translate';

export class DocumentManager implements vscode.Disposable {
  private readonly sessions = new Map<string, DocumentSession>();
  private readonly creating = new Map<string, Promise<DocumentSession>>();
  private readonly importActions = new Map<string, ImportOnOpenAction>();
  private readonly syncOnOpen = new Map<string, PendingMarkdownSync>();
  private active: DocumentSession | undefined;
  private disposed = false;

  constructor(private readonly context: vscode.ExtensionContext) {
    this.context.subscriptions.push(
      vscode.workspace.onDidCloseTextDocument((document) => {
        const key = document.uri.toString();
        const session = this.sessions.get(key);
        if (session && !session.hasViews) {
          session.dispose();
          this.sessions.delete(key);
        }
      }),
    );
  }

  async getOrCreate(document: vscode.TextDocument): Promise<DocumentSession> {
    const key = document.uri.toString();
    const existing = this.sessions.get(key);
    if (existing && existing.matchesDocument(document)) {
      return existing;
    }
    if (existing) {
      // The editor was closed and reopened while an old session survived.
      // Reusing it would write through a stale TextDocument.
      this.sessions.delete(key);
      if (this.active === existing) {
        this.active = undefined;
      }
      existing.dispose({ flush: false });
    }
    const pending = this.creating.get(key);
    if (pending) {
      return pending;
    }
    const promise = DocumentSession.create(this.context, document, (session) => {
      this.active = session;
    })
      .then((session) => {
        if (this.disposed) {
          session.dispose();
          throw new Error('Document manager is disposed.');
        }
        this.sessions.set(key, session);
        this.creating.delete(key);
        return session;
      })
      .catch((error) => {
        this.creating.delete(key);
        logError('Failed to create document session.', error);
        throw error;
      });
    this.creating.set(key, promise);
    return promise;
  }

  get(uri: vscode.Uri): DocumentSession | undefined {
    const session = this.sessions.get(uri.toString());
    return session && session.isDocumentOpen ? session : undefined;
  }

  getActive(): DocumentSession | undefined {
    if (this.active && this.active.isDocumentOpen) {
      return this.active;
    }
    for (const session of this.sessions.values()) {
      if (session.isDocumentOpen) {
        return session;
      }
    }
    return undefined;
  }

  markImportPromptOnOpen(uri: vscode.Uri): void {
    this.importActions.set(uri.toString(), 'prompt');
  }

  /** Translates a newly imported document as soon as its editor opens, without a prompt. */
  markImportTranslateOnOpen(uri: vscode.Uri): void {
    this.importActions.set(uri.toString(), 'translate');
  }

  consumeImportActionOnOpen(uri: vscode.Uri): ImportOnOpenAction | undefined {
    const key = uri.toString();
    const action = this.importActions.get(key);
    this.importActions.delete(key);
    return action;
  }

  /** Requests a Markdown sync as soon as the target document's custom editor is ready. */
  markSyncOnOpen(uri: vscode.Uri, sourceUri: vscode.Uri): void {
    this.syncOnOpen.set(uri.toString(), { sourceUri });
  }

  cancelSyncOnOpen(uri: vscode.Uri): void {
    this.syncOnOpen.delete(uri.toString());
  }

  consumeSyncOnOpen(uri: vscode.Uri): PendingMarkdownSync | undefined {
    const pending = this.syncOnOpen.get(uri.toString());
    this.syncOnOpen.delete(uri.toString());
    return pending;
  }

  /**
   * Starts a pending sync as soon as the target session exists. `vscode.openWith`
   * focuses an already-open custom editor without resolving it again, so the
   * provider may never consume a request that was only registered for resolve.
   */
  flushSyncOnOpen(uri: vscode.Uri): void {
    const key = uri.toString();
    const pending = this.syncOnOpen.get(key);
    if (!pending) {
      return;
    }
    const session = this.get(uri);
    if (!session) {
      return;
    }
    this.syncOnOpen.delete(key);
    logInfo(`Starting Markdown sync for ${uri.fsPath} from ${pending.sourceUri.fsPath}.`);
    void session.syncFromMarkdown(pending.sourceUri);
  }

  setActive(session: DocumentSession): void {
    this.active = session;
  }

  release(uri: vscode.Uri): void {
    const key = uri.toString();
    const session = this.sessions.get(key);
    if (session && !session.hasViews) {
      session.dispose();
      this.sessions.delete(key);
    }
    if (this.active === session) {
      this.active = undefined;
    }
  }

  /**
   * Drops an open session without writing its model back. Used when a file is
   * about to be replaced, so a stale session cannot race the new content.
   */
  close(uri: vscode.Uri): void {
    const key = uri.toString();
    this.syncOnOpen.delete(key);
    const session = this.sessions.get(key);
    this.sessions.delete(key);
    if (this.active === session) {
      this.active = undefined;
    }
    session?.dispose({ flush: false });
  }

  all(): DocumentSession[] {
    return [...this.sessions.values()].filter((session) => session.isDocumentOpen);
  }

  async reloadSettings(): Promise<void> {
    await Promise.all(this.all().map((session) => session.reloadSettings()));
  }

  dispose(): void {
    this.disposed = true;
    for (const session of this.sessions.values()) {
      session.dispose();
    }
    this.sessions.clear();
    this.creating.clear();
    this.importActions.clear();
    this.syncOnOpen.clear();
  }
}
