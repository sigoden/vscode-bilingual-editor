import * as assert from 'node:assert';
import * as os from 'node:os';
import * as path from 'node:path';
import * as vscode from 'vscode';

const COMMANDS = [
  'bilingualEditor.newDocument',
  'bilingualEditor.importMarkdown',
  'bilingualEditor.syncFromMarkdown',
  'bilingualEditor.exportSourceMarkdown',
  'bilingualEditor.exportTargetMarkdown',
  'bilingualEditor.retranslateDocument',
  'bilingualEditor.configureProvider',
  'bilingualEditor.setApiKey',
  'bilingualEditor.resumeTranslation',
  'bilingualEditor.showLogs',
];

function delay(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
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

  await vscode.commands.executeCommand('bilingualEditor.showLogs');
  await vscode.commands.executeCommand('bilingualEditor.resumeTranslation');
}
