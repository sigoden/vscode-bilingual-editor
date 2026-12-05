import { beforeEach, describe, expect, it, vi } from 'vitest';
import type * as vscode from 'vscode';
import type { DocumentSession } from '../../src/editor/documentSession';

const state = vi.hoisted(() => ({
  create: vi.fn(),
}));

vi.mock('vscode', () => ({
  workspace: {
    onDidCloseTextDocument: () => ({ dispose: () => undefined }),
  },
  window: {
    createOutputChannel: () => ({
      appendLine: () => undefined,
      show: () => undefined,
      dispose: () => undefined,
    }),
  },
}));

vi.mock('../../src/editor/documentSession', () => {
  class DocumentSession {
    static create = state.create;
  }
  return { DocumentSession };
});

import { DocumentManager } from '../../src/editor/documentManager';

function uri(path: string): vscode.Uri {
  return {
    fsPath: path,
    toString: () => `file:///${path}`,
  } as unknown as vscode.Uri;
}

function fakeSession(overrides: Partial<Record<keyof DocumentSession, unknown>> = {}): DocumentSession {
  return {
    isDisposed: false,
    isDocumentOpen: true,
    hasViews: true,
    matchesDocument: vi.fn().mockReturnValue(true),
    syncFromMarkdown: vi.fn().mockResolvedValue(undefined),
    dispose: vi.fn(),
    ...overrides,
  } as unknown as DocumentSession;
}

function fakeDocument(target: vscode.Uri): vscode.TextDocument {
  return {
    uri: target,
    getText: () => '',
  } as unknown as vscode.TextDocument;
}

function createManager(): DocumentManager {
  const context = {
    subscriptions: { push: () => undefined },
  } as unknown as vscode.ExtensionContext;
  return new DocumentManager(context);
}

function sessionsOf(manager: DocumentManager): Map<string, DocumentSession> {
  return (manager as unknown as { sessions: Map<string, DocumentSession> }).sessions;
}

describe('document manager sync requests', () => {
  beforeEach(() => {
    state.create.mockReset();
  });

  it('starts a pending sync immediately when the target session already exists', () => {
    const manager = createManager();
    const target = uri('.bilingual/README.bilingual.json');
    const source = uri('README.md');
    const session = fakeSession();
    sessionsOf(manager).set(target.toString(), session);

    manager.markSyncOnOpen(target, source);
    manager.flushSyncOnOpen(target);

    expect(session.syncFromMarkdown).toHaveBeenCalledWith(source);
    expect(manager.consumeSyncOnOpen(target)).toBeUndefined();
  });

  it('leaves the request pending until a session is created', () => {
    const manager = createManager();
    const target = uri('.bilingual/README.bilingual.json');
    const source = uri('README.md');

    manager.markSyncOnOpen(target, source);
    manager.flushSyncOnOpen(target);

    expect(manager.consumeSyncOnOpen(target)).toEqual({ sourceUri: source });
  });

  it('does not start a sync through a session whose document was closed', () => {
    const manager = createManager();
    const target = uri('.bilingual/README.bilingual.json');
    const source = uri('README.md');
    const session = fakeSession({ isDocumentOpen: false });
    sessionsOf(manager).set(target.toString(), session);

    manager.markSyncOnOpen(target, source);
    manager.flushSyncOnOpen(target);

    expect(session.syncFromMarkdown).not.toHaveBeenCalled();
    expect(manager.consumeSyncOnOpen(target)).toEqual({ sourceUri: source });
    expect(manager.get(target)).toBeUndefined();
  });

  it('does not start a second sync after the provider consumed the request', () => {
    const manager = createManager();
    const target = uri('.bilingual/README.bilingual.json');
    const source = uri('README.md');
    const session = fakeSession();
    sessionsOf(manager).set(target.toString(), session);

    manager.markSyncOnOpen(target, source);
    expect(manager.consumeSyncOnOpen(target)).toEqual({ sourceUri: source });
    manager.flushSyncOnOpen(target);

    expect(session.syncFromMarkdown).not.toHaveBeenCalled();
  });

  it('clears a pending request when the target is closed', () => {
    const manager = createManager();
    const target = uri('.bilingual/README.bilingual.json');
    const source = uri('README.md');

    manager.markSyncOnOpen(target, source);
    manager.close(target);

    expect(manager.consumeSyncOnOpen(target)).toBeUndefined();
  });
});

describe('document manager sessions', () => {
  beforeEach(() => {
    state.create.mockReset();
  });

  it('discards a session whose document was closed before creating a new one', async () => {
    const manager = createManager();
    const target = uri('.bilingual/README.bilingual.json');
    const document = fakeDocument(target);
    const stale = fakeSession({
      isDocumentOpen: false,
      matchesDocument: vi.fn().mockReturnValue(false),
    });
    const fresh = fakeSession();
    sessionsOf(manager).set(target.toString(), stale);
    state.create.mockResolvedValue(fresh);

    const session = await manager.getOrCreate(document);

    expect(stale.dispose).toHaveBeenCalledWith({ flush: false });
    expect(session).toBe(fresh);
    expect(sessionsOf(manager).get(target.toString())).toBe(fresh);
  });

  it('reuses a session that still matches the requested document', async () => {
    const manager = createManager();
    const target = uri('.bilingual/README.bilingual.json');
    const document = fakeDocument(target);
    const existing = fakeSession();
    sessionsOf(manager).set(target.toString(), existing);

    const session = await manager.getOrCreate(document);

    expect(session).toBe(existing);
    expect(state.create).not.toHaveBeenCalled();
  });
});
