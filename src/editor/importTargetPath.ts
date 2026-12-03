import * as path from 'node:path';

/** Default folder for imported bilingual documents, relative to the owning workspace folder. */
export const DEFAULT_IMPORT_DIRECTORY = '.bilingual';

export interface ImportTargetInput {
  /** fsPath of the workspace folder that owns the Markdown file. */
  workspaceFolder: string | undefined;
  /** fsPath of the source Markdown file. */
  sourcePath: string;
  /** Configured output directory. An empty string keeps the legacy sibling layout. */
  outputDirectory: string;
}

/** The historic layout: a sibling of the Markdown file, without its extension. */
export function legacyImportTargetPath(sourcePath: string): string {
  const base = path.basename(sourcePath, path.extname(sourcePath));
  return path.join(path.dirname(sourcePath), `${base}.bilingual.json`);
}

/**
 * Maps a Markdown file to `<workspaceFolder>/<outputDirectory>/<relativeDir>/<name>.bilingual.json`.
 * Returns undefined when the source is outside the workspace folder or the setting is empty.
 * Invalid settings fall back to the default directory instead of escaping the workspace.
 */
export function workspaceImportTargetPath(input: ImportTargetInput): string | undefined {
  const { workspaceFolder, sourcePath, outputDirectory } = input;
  if (!workspaceFolder || outputDirectory.trim().length === 0) {
    return undefined;
  }
  const root = path.resolve(workspaceFolder);
  const relative = path.relative(root, path.resolve(sourcePath));
  if (!relative || path.isAbsolute(relative) || relative === '..' || relative.startsWith(`..${path.sep}`)) {
    return undefined;
  }
  const base = path.basename(relative, path.extname(relative));
  return path.join(root, normalizeDirectory(outputDirectory), path.dirname(relative), `${base}.bilingual.json`);
}

export function normalizeDirectory(value: string): string {
  const parts = value.trim().split(/[\\/]+/).filter((part) => part.length > 0 && part !== '.');
  if (path.isAbsolute(value.trim()) || parts.length === 0 || parts.some((part) => part === '..')) {
    return DEFAULT_IMPORT_DIRECTORY;
  }
  return path.join(...parts);
}
