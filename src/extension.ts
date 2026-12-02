import * as path from 'node:path';
import * as vscode from 'vscode';
import { DocumentManager } from './editor/documentManager';
import { BilingualEditorProvider } from './editor/bilingualEditorProvider';
import { VIEW_TYPE } from './editor/protocol';
import { createStarterDocument, migrate } from './document/migration';
import { serializeDocument } from './document/serialize';
import { markdownToDocument } from './document/markdown/import';
import { documentToMarkdown } from './document/markdown/export';
import { setApiKey } from './config/secrets';
import { saveProviderKind } from './config/settings';
import { disposeLog, getLogChannel, logError, logInfo } from './utils/log';

let manager: DocumentManager | undefined;

export function activate(context: vscode.ExtensionContext): void {
  const version = (context.extension.packageJSON as { version?: string }).version ?? 'unknown';
  logInfo(`Bilingual Editor activated (v${version}).`);
  manager = new DocumentManager(context);
  context.subscriptions.push(manager);
  context.subscriptions.push(BilingualEditorProvider.register(context, manager));

  context.subscriptions.push(
    vscode.commands.registerCommand('bilingualEditor.newDocument', () => newDocument(context)),
    vscode.commands.registerCommand('bilingualEditor.importMarkdown', (uri?: vscode.Uri) =>
      importMarkdown(context, uri),
    ),
    vscode.commands.registerCommand('bilingualEditor.syncFromMarkdown', () => syncFromMarkdown()),
    vscode.commands.registerCommand('bilingualEditor.exportSourceMarkdown', () =>
      exportMarkdown('primary'),
    ),
    vscode.commands.registerCommand('bilingualEditor.exportTargetMarkdown', () =>
      exportMarkdown('secondary'),
    ),
    vscode.commands.registerCommand('bilingualEditor.retranslateDocument', async () => {
      const session = manager?.getActive();
      if (!session) {
        void vscode.window.showWarningMessage('Open a bilingual document first.');
        return;
      }
      session.retranslateDocument();
      logInfo(`Retranslate requested for ${session.uri.fsPath}.`);
    }),
    vscode.commands.registerCommand('bilingualEditor.configureProvider', async () => {
      const session = manager?.getActive();
      if (session) {
        session.openSettingsPanel();
        return;
      }
      await configureProviderWithoutSession(context);
    }),
    vscode.commands.registerCommand('bilingualEditor.setApiKey', async () => {
      await promptForApiKey(context);
    }),
    vscode.commands.registerCommand('bilingualEditor.resumeTranslation', () => {
      logInfo('Resume translation requested.');
      manager?.resumeAll();
    }),
    vscode.commands.registerCommand('bilingualEditor.showLogs', () => getLogChannel().show(true)),
  );

  context.subscriptions.push(
    vscode.workspace.onWillSaveTextDocument((event) => {
      const session = manager?.get(event.document.uri);
      if (session) {
        event.waitUntil(session.flush());
      }
    }),
    vscode.workspace.onDidChangeConfiguration((event) => {
      if (event.affectsConfiguration('bilingualEditor')) {
        void manager?.reloadSettings();
      }
    }),
  );
}

export function deactivate(): void {
  logInfo('Bilingual Editor deactivated.');
  manager?.dispose();
  manager = undefined;
  disposeLog();
}

async function newDocument(context: vscode.ExtensionContext): Promise<void> {
  const primaryLang = await vscode.window.showInputBox({
    title: 'New Bilingual Document',
    prompt: 'Primary language (BCP-47)',
    value: 'en',
    validateInput: validateLang,
  });
  if (!primaryLang) {
    return;
  }
  const secondaryLang = await vscode.window.showInputBox({
    title: 'New Bilingual Document',
    prompt: 'Secondary language (BCP-47)',
    value: primaryLang.toLowerCase().startsWith('en') ? 'zh-CN' : 'en',
    validateInput: (value) => validateLang(value) ?? (value === primaryLang ? 'Must differ from the primary language.' : undefined),
  });
  if (!secondaryLang) {
    return;
  }
  const chosen = await saveDialog('untitled.bilingual.json', 'Bilingual JSON', ['json']);
  if (!chosen) {
    return;
  }
  const uri = ensureBilingualFileName(chosen);
  const doc = createStarterDocument(primaryLang, secondaryLang);
  await vscode.workspace.fs.writeFile(uri, new TextEncoder().encode(serializeDocument(doc)));
  logInfo(`Created bilingual document at ${uri.fsPath}.`);
  await vscode.commands.executeCommand('vscode.openWith', uri, VIEW_TYPE);
  void context;
}

async function importMarkdown(context: vscode.ExtensionContext, sourceUri?: vscode.Uri): Promise<void> {
  const selected =
    sourceUri ??
    (
      await vscode.window.showOpenDialog({
        canSelectMany: false,
        filters: { Markdown: ['md', 'markdown'] },
        title: 'Import Markdown',
        defaultUri: activeMarkdownUri(),
      })
    )?.[0];
  if (!selected) {
    return;
  }
  let markdown: string;
  try {
    const bytes = await vscode.workspace.fs.readFile(selected);
    markdown = new TextDecoder().decode(bytes);
  } catch (error) {
    logError('Reading Markdown failed.', error);
    void vscode.window.showErrorMessage('Could not read the Markdown file.');
    return;
  }

  const primaryLang = await vscode.window.showInputBox({
    title: 'Import Markdown',
    prompt: 'Language of this Markdown file (BCP-47)',
    value: 'en',
    validateInput: validateLang,
  });
  if (!primaryLang) {
    return;
  }
  const secondaryLang = await vscode.window.showInputBox({
    title: 'Import Markdown',
    prompt: 'Secondary language (BCP-47)',
    value: primaryLang.toLowerCase().startsWith('en') ? 'zh-CN' : 'en',
    validateInput: (value) => validateLang(value) ?? (value === primaryLang ? 'Must differ from the primary language.' : undefined),
  });
  if (!secondaryLang) {
    return;
  }

  const document = migrate(
    markdownToDocument(markdown, {
      lang: primaryLang,
      secondaryLang,
    }),
  );

  const baseName = path.basename(selected.fsPath, path.extname(selected.fsPath));
  const chosen = await saveDialog(`${baseName}.bilingual.json`, 'Bilingual JSON', ['json'], selected);
  if (!chosen) {
    return;
  }
  const uri = ensureBilingualFileName(chosen);
  await vscode.workspace.fs.writeFile(uri, new TextEncoder().encode(serializeDocument(document)));
  manager?.markImportPromptOnOpen(uri);
  logInfo(`Imported Markdown from ${selected.fsPath} into ${uri.fsPath}.`);
  await vscode.commands.executeCommand('vscode.openWith', uri, VIEW_TYPE);
  void context;
}

async function syncFromMarkdown(): Promise<void> {
  const session = manager?.getActive();
  if (!session) {
    void vscode.window.showWarningMessage('Open a bilingual document first.');
    return;
  }
  const folder = vscode.Uri.file(path.dirname(session.uri.fsPath));
  const selected = await vscode.window.showOpenDialog({
    canSelectMany: false,
    filters: { Markdown: ['md', 'markdown'] },
    title: 'Sync from Markdown',
    defaultUri: folder,
  });
  const uri = selected?.[0];
  if (!uri) {
    return;
  }

  let markdown: string;
  try {
    const bytes = await vscode.workspace.fs.readFile(uri);
    markdown = new TextDecoder().decode(bytes);
  } catch (error) {
    logError('Reading Markdown for sync failed.', error);
    void vscode.window.showErrorMessage('Could not read the selected Markdown file.');
    return;
  }

  await session.syncFromMarkdown(markdown, path.basename(uri.fsPath));
  logInfo(`Markdown sync requested for ${session.uri.fsPath} from ${uri.fsPath}.`);
}

async function exportMarkdown(which: 'primary' | 'secondary'): Promise<void> {
  const session = manager?.getActive();
  if (!session) {
    void vscode.window.showWarningMessage('Open a bilingual document first.');
    return;
  }
  await session.flush();
  const lang =
    which === 'primary' ? session.model.meta.primaryLang : session.model.meta.secondaryLang;
  const base = path.basename(session.uri.fsPath).replace(/\.bilingual\.json$/i, '');
  const uri = await saveDialog(`${base}.${lang}.md`, 'Markdown', ['md'], session.uri);
  if (!uri) {
    return;
  }
  const markdown = documentToMarkdown(session.model, lang);
  await vscode.workspace.fs.writeFile(uri, new TextEncoder().encode(markdown));
  logInfo(`Exported ${lang} Markdown to ${uri.fsPath}.`);
}

interface ProviderQuickPick extends vscode.QuickPickItem {
  action: 'apiKey' | 'settings' | 'mock';
}

async function configureProviderWithoutSession(context: vscode.ExtensionContext): Promise<void> {
  const picked = await vscode.window.showQuickPick<ProviderQuickPick>(
    [
      {
        label: 'Set API key',
        description: 'Stored in VS Code SecretStorage; needed by OpenAI-compatible providers.',
        action: 'apiKey',
      },
      {
        label: 'Open provider settings',
        description: 'Choose the provider kind and set the base URL and model.',
        action: 'settings',
      },
      {
        label: 'Use mock provider',
        description: 'Translate without an API key for demos and tests.',
        action: 'mock',
      },
    ],
    { title: 'Bilingual Editor: Configure Provider' },
  );
  if (!picked) {
    return;
  }
  if (picked.action === 'apiKey') {
    if (await promptForApiKey(context)) {
      await vscode.commands.executeCommand('workbench.action.openSettings', 'bilingualEditor.provider');
    }
    return;
  }
  if (picked.action === 'settings') {
    await vscode.commands.executeCommand('workbench.action.openSettings', 'bilingualEditor.provider');
    return;
  }
  await saveProviderKind('mock');
  logInfo('Provider kind switched to mock from the command palette.');
  void vscode.window.showInformationMessage(
    'Bilingual Editor now uses the mock provider. Translation works without an API key.',
  );
}

async function promptForApiKey(context: vscode.ExtensionContext): Promise<boolean> {
  const value = await vscode.window.showInputBox({
    title: 'Bilingual Editor: Set API Key',
    prompt: 'Stored in VS Code SecretStorage. Submit an empty value to remove the stored key.',
    placeHolder: 'API key',
    password: true,
    ignoreFocusOut: true,
  });
  if (value === undefined) {
    return false;
  }
  await setApiKey(context.secrets, value);
  await manager?.reloadSettings();
  if (value.trim().length === 0) {
    logInfo('API key cleared from the set-key prompt.');
    void vscode.window.showInformationMessage('Bilingual Editor API key cleared.');
    return true;
  }
  logInfo('API key stored in SecretStorage.');
  void vscode.window.showInformationMessage('Bilingual Editor API key saved.');
  return true;
}

function ensureBilingualFileName(uri: vscode.Uri): vscode.Uri {
  if (/\.bilingual\.json$/i.test(uri.fsPath)) {
    return uri;
  }
  const base = /\.json$/i.test(uri.fsPath) ? uri.fsPath.replace(/\.json$/i, '') : uri.fsPath;
  return vscode.Uri.file(`${base}.bilingual.json`);
}

function validateLang(value: string): string | undefined {
  if (!/^[A-Za-z]{2,8}(-[A-Za-z0-9]{1,8})*$/.test(value.trim())) {
    return 'Use a BCP-47 language code such as en, zh-CN, ja, or de.';
  }
  return undefined;
}

function activeMarkdownUri(): vscode.Uri | undefined {
  const document = vscode.window.activeTextEditor?.document;
  if (!document || document.uri.scheme !== 'file') {
    return undefined;
  }
  const extension = path.extname(document.uri.fsPath).toLowerCase();
  if (document.languageId !== 'markdown' && extension !== '.md' && extension !== '.markdown') {
    return undefined;
  }
  return document.uri;
}

async function saveDialog(
  defaultName: string,
  filterName: string,
  extensions: string[],
  relativeTo?: vscode.Uri,
): Promise<vscode.Uri | undefined> {
  let folder = vscode.workspace.workspaceFolders?.[0]?.uri;
  if (relativeTo) {
    folder = vscode.Uri.file(path.dirname(relativeTo.fsPath));
  }
  return vscode.window.showSaveDialog({
    ...(folder ? { defaultUri: vscode.Uri.joinPath(folder, defaultName) } : {}),
    filters: { [filterName]: extensions },
    saveLabel: 'Save',
  });
}
