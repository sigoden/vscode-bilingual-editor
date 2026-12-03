import * as path from 'node:path';
import * as vscode from 'vscode';

/**
 * Stores the source Markdown path relative to the workspace folder that owns
 * the bilingual document, so a project can be moved without breaking the link.
 * Documents outside a workspace keep an absolute path.
 */
export function encodeSourceMarkdownPath(bilingualUri: vscode.Uri, sourceUri: vscode.Uri): string {
  const folder = vscode.workspace.getWorkspaceFolder(bilingualUri);
  if (!folder) {
    return sourceUri.fsPath;
  }
  return path.relative(folder.uri.fsPath, sourceUri.fsPath).split(path.sep).join('/');
}

/** Returns undefined when a relative path cannot be resolved (no workspace). */
export function resolveSourceMarkdownPath(bilingualUri: vscode.Uri, stored: string): vscode.Uri | undefined {
  if (path.isAbsolute(stored)) {
    return vscode.Uri.file(stored);
  }
  const folder = vscode.workspace.getWorkspaceFolder(bilingualUri);
  if (!folder) {
    return undefined;
  }
  return vscode.Uri.file(path.resolve(folder.uri.fsPath, ...stored.split(/[\\/]+/)));
}

export function sourceMarkdownPickerUri(bilingualUri: vscode.Uri): vscode.Uri {
  const folder = vscode.workspace.getWorkspaceFolder(bilingualUri);
  return folder ? folder.uri : vscode.Uri.file(path.dirname(bilingualUri.fsPath));
}
