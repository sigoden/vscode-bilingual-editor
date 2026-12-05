import * as path from 'node:path';
import * as vscode from 'vscode';
import { readSettings } from '../config/settings';
import { exportMarkdownPath } from './exportTargetPath';

/**
 * Default location for the source Markdown file picker: the directory of the
 * Markdown file that the export mapping reverses from this document. Falls
 * back to the bilingual document's own directory for external documents.
 */
export function markdownPickerUri(bilingualUri: vscode.Uri): vscode.Uri {
  const folder = vscode.workspace.getWorkspaceFolder(bilingualUri);
  const candidate = exportMarkdownPath({
    bilingualPath: bilingualUri.fsPath,
    ...(folder ? { workspaceFolder: folder.uri.fsPath } : {}),
    outputDirectory: readSettings().import.outputDirectory,
  });
  return vscode.Uri.file(path.dirname(candidate));
}
