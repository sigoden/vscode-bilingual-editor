import * as vscode from 'vscode';
import type { BilingualDocument } from '../document/model';
import { documentToMarkdown } from '../document/markdown/export';
import { readSettings } from '../config/settings';
import { logError, logInfo } from '../utils/log';
import { exportMarkdownPath } from './exportTargetPath';
import { resolveSourceMarkdownPath } from './markdownSource';

export type MarkdownExportSide = 'primary' | 'secondary';

/** The parts of a document session that exporting Markdown needs. */
export interface MarkdownExportSession {
  readonly uri: vscode.Uri;
  readonly model: BilingualDocument;
  flush(): Promise<void>;
}

/**
 * Writes one side of the document to a user-chosen Markdown file. The default
 * path prefers the linked source Markdown, then reverses the import mapping;
 * target exports insert the language code before the extension.
 */
export async function exportMarkdown(
  session: MarkdownExportSession,
  which: MarkdownExportSide,
): Promise<void> {
  try {
    await session.flush();
    const lang =
      which === 'primary' ? session.model.meta.primaryLang : session.model.meta.secondaryLang;
    const stored = session.model.meta.sourceMarkdownPath;
    const linked = stored ? resolveSourceMarkdownPath(session.uri, stored) : undefined;
    const target = exportMarkdownPath({
      ...(linked ? { linkedSourcePath: linked.fsPath } : {}),
      bilingualPath: session.uri.fsPath,
      workspaceFolder: vscode.workspace.getWorkspaceFolder(session.uri)?.uri.fsPath,
      outputDirectory: readSettings().import.outputDirectory,
      ...(which === 'secondary' ? { lang } : {}),
    });
    const uri = await vscode.window.showSaveDialog({
      defaultUri: vscode.Uri.file(target),
      filters: { Markdown: ['md', 'markdown'] },
      saveLabel: 'Save',
    });
    if (!uri) {
      return;
    }
    const markdown = documentToMarkdown(session.model, lang);
    await vscode.workspace.fs.writeFile(uri, new TextEncoder().encode(markdown));
    logInfo(`Exported ${lang} Markdown to ${uri.fsPath}.`);
  } catch (error) {
    logError('Exporting Markdown failed.', error);
    void vscode.window.showErrorMessage('Could not export the Markdown file.');
  }
}
