import * as vscode from 'vscode';
import { DocumentSession } from './documentSession';
import { logError } from '../utils/log';

export class DocumentManager implements vscode.Disposable {
  private readonly sessions = new Map<string, DocumentSession>();
  private readonly creating = new Map<string, Promise<DocumentSession>>();
  private readonly importPrompts = new Set<string>();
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
    if (existing && !existing.isDisposed) {
      return existing;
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
    return session && !session.isDisposed ? session : undefined;
  }

  getActive(): DocumentSession | undefined {
    if (this.active && !this.active.isDisposed) {
      return this.active;
    }
    for (const session of this.sessions.values()) {
      if (!session.isDisposed) {
        return session;
      }
    }
    return undefined;
  }

  markImportPromptOnOpen(uri: vscode.Uri): void {
    this.importPrompts.add(uri.toString());
  }

  consumeImportPromptOnOpen(uri: vscode.Uri): boolean {
    return this.importPrompts.delete(uri.toString());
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

  all(): DocumentSession[] {
    return [...this.sessions.values()].filter((session) => !session.isDisposed);
  }

  async reloadSettings(): Promise<void> {
    await Promise.all(this.all().map((session) => session.reloadSettings()));
  }

  resumeAll(): void {
    for (const session of this.all()) {
      session.resumeTranslation();
    }
  }

  dispose(): void {
    this.disposed = true;
    for (const session of this.sessions.values()) {
      session.dispose();
    }
    this.sessions.clear();
    this.creating.clear();
    this.importPrompts.clear();
  }
}
