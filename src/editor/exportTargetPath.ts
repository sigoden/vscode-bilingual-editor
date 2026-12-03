import * as path from 'node:path';
import { DEFAULT_IMPORT_DIRECTORY, normalizeDirectory } from './importTargetPath';

export interface ExportMarkdownPathInput {
  /** Absolute fsPath of the linked source Markdown, when the document records one. */
  linkedSourcePath?: string;
  /** fsPath of the `.bilingual.json` document. */
  bilingualPath: string;
  /** fsPath of the workspace folder that owns the document. */
  workspaceFolder?: string;
  /** Configured import output directory, used to reverse the import mapping. */
  outputDirectory: string;
  /** Language code inserted before the extension for target exports. */
  lang?: string;
}

/**
 * Default export path for a bilingual document: the linked source Markdown
 * when the document records one, otherwise the inverse of the import mapping.
 * Managed documents map `<root>/.bilingual/docs/guide.bilingual.json` back to
 * `<root>/docs/guide.md`; anything else falls back to a sibling Markdown file.
 */
export function exportMarkdownPath(input: ExportMarkdownPathInput): string {
  const sourcePath = input.linkedSourcePath ?? reverseImportPath(input);
  return input.lang === undefined ? sourcePath : insertLanguage(sourcePath, input.lang);
}

function reverseImportPath(input: ExportMarkdownPathInput): string {
  const bilingualPath = path.resolve(input.bilingualPath);
  if (input.workspaceFolder) {
    const root = path.resolve(input.workspaceFolder);
    for (const directory of candidateDirectories(input.outputDirectory)) {
      const managedRoot = path.join(root, directory);
      const relative = path.relative(managedRoot, bilingualPath);
      if (isInside(relative)) {
        return path.join(root, path.dirname(relative), markdownFileName(path.basename(relative)));
      }
    }
  }
  return path.join(path.dirname(bilingualPath), markdownFileName(path.basename(bilingualPath)));
}

/**
 * The configured directory wins, but the default is tried as well so documents
 * still reverse correctly after `import.outputDirectory` changes.
 */
function candidateDirectories(outputDirectory: string): string[] {
  const directories: string[] = [];
  if (outputDirectory.trim().length > 0) {
    directories.push(normalizeDirectory(outputDirectory));
  }
  if (!directories.includes(DEFAULT_IMPORT_DIRECTORY)) {
    directories.push(DEFAULT_IMPORT_DIRECTORY);
  }
  return directories;
}

function isInside(relative: string): boolean {
  return (
    relative.length > 0 &&
    !path.isAbsolute(relative) &&
    relative !== '..' &&
    !relative.startsWith(`..${path.sep}`)
  );
}

function markdownFileName(fileName: string): string {
  return `${fileName.replace(/\.bilingual\.json$/i, '').replace(/\.json$/i, '')}.md`;
}

function insertLanguage(filePath: string, lang: string): string {
  const extension = path.extname(filePath);
  const base = path.basename(filePath, extension);
  const language = lang.replace(/[\\/:*?"<>|]+/g, '-');
  const name = extension.length > 0 ? `${base}.${language}${extension}` : `${base}.${language}`;
  return path.join(path.dirname(filePath), name);
}
