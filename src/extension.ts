import * as path from 'node:path';
import * as vscode from 'vscode';
import { DocumentManager } from './editor/documentManager';
import { BilingualEditorProvider } from './editor/bilingualEditorProvider';
import type { DocumentSession } from './editor/documentSession';
import { encodeSourceMarkdownPath, resolveSourceMarkdownPath } from './editor/markdownSource';
import { legacyImportTargetPath, workspaceImportTargetPath } from './editor/importTargetPath';
import { exportMarkdownPath } from './editor/exportTargetPath';
import { VIEW_TYPE } from './editor/protocol';
import { createStarterDocument, migrate } from './document/migration';
import { serializeDocument } from './document/serialize';
import { markdownToDocument } from './document/markdown/import';
import { documentToMarkdown } from './document/markdown/export';
import { setApiKey } from './config/secrets';
import { readSettings, saveProviderKind } from './config/settings';
import { resolveDocumentLanguages, validateLang } from './config/languagePrompt';
import { detectDocumentLanguage } from './language/detect';
import { disposeLog, logError, logInfo } from './utils/log';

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
    vscode.commands.registerCommand('bilingualEditor.exportSourceMarkdown', () =>
      exportMarkdown('primary'),
    ),
    vscode.commands.registerCommand('bilingualEditor.exportTargetMarkdown', () =>
      exportMarkdown('secondary'),
    ),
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
  const { primaryLang, secondLang } = readSettings().language;
  const pair = await resolveDocumentLanguages({ primaryLang, secondLang });
  if (!pair) {
    return;
  }
  const chosen = await saveDialog(
    defaultSaveUri('untitled.bilingual.json'),
    'Bilingual JSON',
    ['json'],
  );
  if (!chosen) {
    return;
  }
  const uri = ensureBilingualFileName(chosen);
  const doc = createStarterDocument(pair.primary, pair.secondary);
  await vscode.workspace.fs.writeFile(uri, new TextEncoder().encode(serializeDocument(doc)));
  logInfo(`Created bilingual document at ${uri.fsPath}.`);
  await vscode.commands.executeCommand('vscode.openWith', uri, VIEW_TYPE);
  void context;
}

async function importMarkdown(context: vscode.ExtensionContext, sourceUri?: vscode.Uri): Promise<void> {
  let fromActiveEditor = false;
  let selected = sourceUri;
  if (!selected) {
    const active = activeMarkdownUri();
    if (active) {
      selected = active;
      fromActiveEditor = true;
    }
  }
  if (!selected) {
    selected = (
      await vscode.window.showOpenDialog({
        canSelectMany: false,
        filters: { Markdown: ['md', 'markdown'] },
        title: 'Import Markdown',
      })
    )?.[0];
  }
  if (!selected || selected.scheme !== 'file') {
    return;
  }

  const folder = vscode.workspace.getWorkspaceFolder(selected);
  const outputDirectory = readSettings().import.outputDirectory;
  const legacy = legacyImportTargetPath(selected.fsPath);
  const managed = workspaceImportTargetPath({
    workspaceFolder: folder?.uri.fsPath,
    sourcePath: selected.fsPath,
    outputDirectory,
  });

  // An existing document wins: the legacy sibling first, then the managed path.
  for (const candidate of [legacy, ...(managed ? [managed] : [])]) {
    const uri = vscode.Uri.file(candidate);
    try {
      const stat = await vscode.workspace.fs.stat(uri);
      if (!(stat.type & vscode.FileType.File)) {
        continue;
      }
    } catch {
      continue;
    }
    manager?.markSyncOnOpen(uri, selected);
    try {
      await vscode.commands.executeCommand('vscode.openWith', uri, VIEW_TYPE);
    } catch (error) {
      manager?.cancelSyncOnOpen(uri);
      logError('Opening an existing bilingual document failed.', error);
    }
    void context;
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

  const { primaryLang, secondLang } = readSettings().language;
  const detection = detectDocumentLanguage(markdown);
  const pair = await resolveDocumentLanguages({ primaryLang, secondLang, detection });
  if (!pair) {
    return;
  }

  const document = migrate(
    markdownToDocument(markdown, {
      lang: pair.primary,
      secondaryLang: pair.secondary,
    }),
  );

  const uri = vscode.Uri.file(managed ?? legacy);
  await closeEditorsFor(uri);
  await ensureParentDirectory(uri);
  document.meta.sourceMarkdownPath = encodeSourceMarkdownPath(uri, selected);
  await vscode.workspace.fs.writeFile(uri, new TextEncoder().encode(serializeDocument(document)));
  if (fromActiveEditor) {
    manager?.markImportTranslateOnOpen(uri);
  } else {
    manager?.markImportPromptOnOpen(uri);
  }
  logInfo(`Imported Markdown from ${selected.fsPath} into ${uri.fsPath}.`);
  await vscode.commands.executeCommand('vscode.openWith', uri, VIEW_TYPE);
  void context;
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
  const uri = await saveDialog(defaultExportUri(session, which, lang), 'Markdown', [
    'md',
    'markdown',
  ]);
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

async function ensureParentDirectory(uri: vscode.Uri): Promise<void> {
  const directory = path.dirname(uri.fsPath);
  const root = path.parse(directory).root;
  let current = root;
  for (const segment of directory.slice(root.length).split(path.sep)) {
    if (segment.length === 0) {
      continue;
    }
    current = path.join(current, segment);
    await vscode.workspace.fs.createDirectory(vscode.Uri.file(current));
  }
}

/**
 * Discards an open editor for a file that is about to be replaced. Without this,
 * a session left over from the old file (for example after its folder was
 * deleted) can write a stale model while the new document is being created.
 */
async function closeEditorsFor(uri: vscode.Uri): Promise<void> {
  const key = uri.toString();
  manager?.close(uri);
  const tabs: vscode.Tab[] = [];
  for (const group of vscode.window.tabGroups.all) {
    for (const tab of group.tabs) {
      const input = tab.input;
      if (
        (input instanceof vscode.TabInputCustom || input instanceof vscode.TabInputText) &&
        input.uri.toString() === key
      ) {
        tabs.push(tab);
      }
    }
  }
  if (tabs.length > 0) {
    await vscode.window.tabGroups.close(tabs, true);
  }
}

function ensureBilingualFileName(uri: vscode.Uri): vscode.Uri {
  if (/\.bilingual\.json$/i.test(uri.fsPath)) {
    return uri;
  }
  const base = /\.json$/i.test(uri.fsPath) ? uri.fsPath.replace(/\.json$/i, '') : uri.fsPath;
  return vscode.Uri.file(`${base}.bilingual.json`);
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
  defaultUri: vscode.Uri | undefined,
  filterName: string,
  extensions: string[],
): Promise<vscode.Uri | undefined> {
  return vscode.window.showSaveDialog({
    ...(defaultUri ? { defaultUri } : {}),
    filters: { [filterName]: extensions },
    saveLabel: 'Save',
  });
}

function defaultSaveUri(name: string): vscode.Uri | undefined {
  const folder = vscode.workspace.workspaceFolders?.[0]?.uri;
  return folder ? vscode.Uri.joinPath(folder, name) : undefined;
}

/**
 * Prefers the linked source Markdown, then reverses the import mapping. Target
 * exports insert the language code before the extension (`guide.zh-CN.md`).
 */
function defaultExportUri(
  session: DocumentSession,
  which: 'primary' | 'secondary',
  lang: string,
): vscode.Uri {
  const stored = session.model.meta.sourceMarkdownPath;
  const linked = stored ? resolveSourceMarkdownPath(session.uri, stored) : undefined;
  const target = exportMarkdownPath({
    ...(linked ? { linkedSourcePath: linked.fsPath } : {}),
    bilingualPath: session.uri.fsPath,
    workspaceFolder: vscode.workspace.getWorkspaceFolder(session.uri)?.uri.fsPath,
    outputDirectory: readSettings().import.outputDirectory,
    ...(which === 'secondary' ? { lang } : {}),
  });
  return vscode.Uri.file(target);
}
