import * as vscode from 'vscode';
import type { WebviewMessage } from './protocol';
import { VIEW_TYPE } from './protocol';
import type { DocumentManager } from './documentManager';
import type { DocumentSession } from './documentSession';
import { getWebviewHtml } from './webviewHtml';
import { logError, logInfo } from '../utils/log';

export class BilingualEditorProvider implements vscode.CustomTextEditorProvider {
  constructor(
    private readonly context: vscode.ExtensionContext,
    private readonly manager: DocumentManager,
  ) {}

  static register(context: vscode.ExtensionContext, manager: DocumentManager): vscode.Disposable {
    const provider = new BilingualEditorProvider(context, manager);
    return vscode.window.registerCustomEditorProvider(VIEW_TYPE, provider, {
      webviewOptions: { retainContextWhenHidden: false },
      supportsMultipleEditorsPerDocument: true,
    });
  }

  async resolveCustomTextEditor(
    document: vscode.TextDocument,
    panel: vscode.WebviewPanel,
    _token: vscode.CancellationToken,
  ): Promise<void> {
    panel.webview.options = {
      enableScripts: true,
      localResourceRoots: [
        vscode.Uri.joinPath(this.context.extensionUri, 'dist'),
        vscode.Uri.joinPath(this.context.extensionUri, 'media'),
      ],
    };
    panel.webview.html = getWebviewHtml(panel.webview, this.context.extensionUri);
    logInfo(`Resolving custom editor for ${document.uri.fsPath}.`);

    let session: DocumentSession;
    try {
      session = await this.manager.getOrCreate(document);
    } catch (error) {
      logError('Unable to open bilingual editor.', error);
      void vscode.window.showErrorMessage('Bilingual Editor could not open this document.');
      return;
    }

    const messageDisposable = panel.webview.onDidReceiveMessage((message: WebviewMessage) => {
      session.handleMessage(panel.webview, message);
    });

    const viewStateDisposable = panel.onDidChangeViewState(() => {
      if (panel.active) {
        session.setActive();
      }
    });

    session.addWebview(panel.webview);
    const pendingSync = this.manager.consumeSyncOnOpen(document.uri);
    const importAction = this.manager.consumeImportActionOnOpen(document.uri);
    if (pendingSync) {
      void session.syncFromMarkdown(pendingSync.sourceUri);
    } else if (importAction === 'translate') {
      session.translateImported();
    } else if (importAction === 'prompt') {
      session.promptTranslateImported();
    }

    panel.onDidDispose(() => {
      messageDisposable.dispose();
      viewStateDisposable.dispose();
      session.removeWebview(panel.webview);
      if (!session.hasViews) {
        this.manager.release(document.uri);
      }
    });
  }
}
