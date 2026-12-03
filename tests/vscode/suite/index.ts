import * as assert from 'node:assert';
import * as os from 'node:os';
import * as path from 'node:path';
import * as vscode from 'vscode';
import { markdownToDocument } from '../../../src/document/markdown/import';
import { serializeDocument } from '../../../src/document/serialize';

const COMMANDS = [
  'bilingualEditor.newDocument',
  'bilingualEditor.importMarkdown',
  'bilingualEditor.exportSourceMarkdown',
  'bilingualEditor.exportTargetMarkdown',
  'bilingualEditor.configureProvider',
  'bilingualEditor.setApiKey',
];

function delay(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

async function readText(uri: vscode.Uri): Promise<string> {
  return new TextDecoder().decode(await vscode.workspace.fs.readFile(uri));
}

/** Persistence writes through a WorkspaceEdit, so the TextDocument is the live source of truth. */
async function waitForDocumentText(uri: vscode.Uri, text: string, timeoutMs = 4000): Promise<string> {
  const document = await vscode.workspace.openTextDocument(uri);
  const deadline = Date.now() + timeoutMs;
  let content = document.getText();
  while (!content.includes(text) && Date.now() < deadline) {
    await delay(100);
    content = document.getText();
  }
  return content;
}

function fixture(): string {
  return JSON.stringify(
    {
      version: 1,
      meta: {
        primaryLang: 'en',
        secondaryLang: 'zh-CN',
        createdAt: '2026-01-01T00:00:00.000Z',
        updatedAt: '2026-01-01T00:00:00.000Z',
      },
      blocks: [
        {
          id: 'b_intro',
          type: 'paragraph',
          langs: {
            en: { content: [{ type: 'text', text: 'Hello from the integration test.' }], revision: 1, origin: 'import', derivedFrom: null },
          },
        },
      ],
    },
    null,
    2,
  ) + '\n';
}

export async function run(): Promise<void> {
  const extension = vscode.extensions.getExtension('sigoden.vscode-bilingual-editor');
  assert.ok(extension, 'extension should be installed');
  await extension.activate();

  const commands = await vscode.commands.getCommands(true);
  for (const command of COMMANDS) {
    assert.ok(commands.includes(command), `missing command ${command}`);
  }

  const folder = vscode.Uri.file(path.join(os.tmpdir(), `bilingual-editor-${Date.now()}`));
  await vscode.workspace.fs.createDirectory(folder);
  const uri = vscode.Uri.joinPath(folder, 'fixture.bilingual.json');
  await vscode.workspace.fs.writeFile(uri, new TextEncoder().encode(fixture()));

  await vscode.commands.executeCommand('vscode.openWith', uri, 'bilingualEditor.editor');
  await delay(800);
  assert.ok(vscode.window.tabGroups.activeTabGroup.activeTab, 'custom editor tab should open');

  const document = await vscode.workspace.openTextDocument(uri);
  assert.ok(document.getText().includes('Hello from the integration test.'));

  const edited = fixture().replace('Hello from the integration test.', 'Hello after an external edit.');
  const workspaceEdit = new vscode.WorkspaceEdit();
  workspaceEdit.replace(
    uri,
    new vscode.Range(document.positionAt(0), document.positionAt(document.getText().length)),
    edited,
  );
  const applied = await vscode.workspace.applyEdit(workspaceEdit);
  assert.ok(applied, 'external edit should apply');
  assert.ok(await document.save(), 'document should save');
  await delay(200);
  const onDisk = new TextDecoder().decode(await vscode.workspace.fs.readFile(uri));
  assert.ok(onDisk.includes('Hello after an external edit.'));

  // The persistence layer relies on these TextDocument semantics: getText()
  // keeps CRLF and applyEdit normalizes inserted LF to the document EOL.
  const crlfUri = vscode.Uri.joinPath(folder, 'crlf.txt');
  await vscode.workspace.fs.writeFile(crlfUri, new TextEncoder().encode('one\r\ntwo\r\n'));
  const crlfDocument = await vscode.workspace.openTextDocument(crlfUri);
  assert.strictEqual(crlfDocument.eol, vscode.EndOfLine.CRLF);
  assert.ok(crlfDocument.getText().includes('\r\n'), 'getText should keep CRLF');
  const crlfEdit = new vscode.WorkspaceEdit();
  crlfEdit.insert(crlfUri, new vscode.Position(0, 0), 'line\nbreak\n');
  assert.ok(await vscode.workspace.applyEdit(crlfEdit), 'CRLF edit should apply');
  assert.strictEqual(crlfDocument.getText(), 'line\r\nbreak\r\none\r\ntwo\r\n');

  const workspaceFolder = vscode.workspace.workspaceFolders?.[0];
  assert.ok(workspaceFolder, 'test workspace should be open');
  const docs = vscode.Uri.joinPath(workspaceFolder.uri, 'docs');
  await vscode.workspace.fs.createDirectory(docs);
  const markdown =
    'Hello from the integration test. This sentence is long enough for language detection to identify English confidently.\n';
  const markdownUri = vscode.Uri.joinPath(docs, 'guide.md');
  await vscode.workspace.fs.writeFile(markdownUri, new TextEncoder().encode(markdown));

  await vscode.commands.executeCommand('bilingualEditor.importMarkdown', markdownUri);
  await delay(300);

  const imported = vscode.Uri.joinPath(workspaceFolder.uri, '.bilingual', 'docs', 'guide.bilingual.json');
  const importedText = new TextDecoder().decode(await vscode.workspace.fs.readFile(imported));
  const parsed = JSON.parse(importedText) as { meta: { sourceMarkdownPath?: string } };
  assert.strictEqual(parsed.meta.sourceMarkdownPath, 'docs/guide.md');
  assert.ok(importedText.includes('Hello from the integration test.'));
  await assert.rejects(
    async () => vscode.workspace.fs.stat(vscode.Uri.joinPath(docs, 'guide.bilingual.json')),
    'import should not create a legacy sibling',
  );

  // With a Markdown file active, the command imports it without a file picker.
  const activeMarkdown = vscode.Uri.joinPath(docs, 'active.md');
  await vscode.workspace.fs.writeFile(activeMarkdown, new TextEncoder().encode(markdown));
  await vscode.window.showTextDocument(activeMarkdown);
  await vscode.commands.executeCommand('bilingualEditor.importMarkdown');
  await delay(300);
  const activeImported = vscode.Uri.joinPath(
    workspaceFolder.uri,
    '.bilingual',
    'docs',
    'active.bilingual.json',
  );
  // The active-editor path skips both the file picker and the translate prompt:
  // the mock provider's marker must appear in the document on its own.
  const activeText = await waitForDocumentText(activeImported, '[zh-CN]');
  assert.ok(activeText.includes('Hello from the integration test.'));
  assert.ok(activeText.includes('[zh-CN]'), 'the active Markdown import should translate immediately');

  // An explicit URI still wins over the active editor (Explorer context menu).
  const explicitMarkdown = vscode.Uri.joinPath(docs, 'explicit.md');
  await vscode.workspace.fs.writeFile(explicitMarkdown, new TextEncoder().encode(markdown));
  await vscode.window.showTextDocument(activeMarkdown);
  await vscode.commands.executeCommand('bilingualEditor.importMarkdown', explicitMarkdown);
  await delay(300);
  const explicitImported = vscode.Uri.joinPath(
    workspaceFolder.uri,
    '.bilingual',
    'docs',
    'explicit.bilingual.json',
  );
  const explicitText = await readText(explicitImported);
  assert.ok(explicitText.includes('Hello from the integration test.'));
  await delay(800);
  const explicitDocument = await vscode.workspace.openTextDocument(explicitImported);
  assert.ok(
    !explicitDocument.getText().includes('[zh-CN]'),
    'an explicit URI import should still wait for the translate prompt',
  );

  // Re-importing reuses the document and syncs it, without overwriting the file.
  await vscode.commands.executeCommand('bilingualEditor.importMarkdown', markdownUri);
  await delay(300);
  assert.strictEqual(new TextDecoder().decode(await vscode.workspace.fs.readFile(imported)), importedText);

  // An existing sibling from an older version wins over the managed path.
  const legacyMarkdown = vscode.Uri.joinPath(docs, 'legacy.md');
  await vscode.workspace.fs.writeFile(legacyMarkdown, new TextEncoder().encode(markdown));
  const legacy = vscode.Uri.joinPath(docs, 'legacy.bilingual.json');
  const seed = markdownToDocument(markdown, { lang: 'en', secondaryLang: 'zh-CN' });
  await vscode.workspace.fs.writeFile(legacy, new TextEncoder().encode(serializeDocument(seed)));
  await vscode.commands.executeCommand('bilingualEditor.importMarkdown', legacyMarkdown);
  await delay(500);
  await assert.rejects(
    async () => vscode.workspace.fs.stat(vscode.Uri.joinPath(workspaceFolder.uri, '.bilingual', 'docs', 'legacy.bilingual.json')),
    'the legacy sibling should be reused instead of creating a managed file',
  );
  const openedLegacy = await vscode.workspace.openTextDocument(legacy);
  assert.ok(
    openedLegacy.getText().includes('docs/legacy.md'),
    'reuse should sync and record the source',
  );
}
