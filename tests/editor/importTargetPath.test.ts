import * as path from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import {
  DEFAULT_IMPORT_DIRECTORY,
  legacyImportTargetPath,
  workspaceImportTargetPath,
} from '../../src/editor/importTargetPath';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), 'repo');

interface TargetOptions {
  outputDirectory?: string;
  workspaceFolder?: string;
}

function target(source: string, options: TargetOptions = {}): string | undefined {
  return workspaceImportTargetPath({
    workspaceFolder: 'workspaceFolder' in options ? options.workspaceFolder : root,
    sourcePath: source,
    outputDirectory: options.outputDirectory ?? DEFAULT_IMPORT_DIRECTORY,
  });
}

describe('import target paths', () => {
  it('maps nested Markdown into .bilingual without the source extension', () => {
    expect(target(path.join(root, 'docs', 'guide.md'))).toBe(
      path.join(root, '.bilingual', 'docs', 'guide.bilingual.json'),
    );
  });

  it('keeps the directory nesting, including root-level files', () => {
    expect(target(path.join(root, 'guide.md'))).toBe(
      path.join(root, '.bilingual', 'guide.bilingual.json'),
    );
    expect(target(path.join(root, 'docs', 'en', 'guide.md'))).toBe(
      path.join(root, '.bilingual', 'docs', 'en', 'guide.bilingual.json'),
    );
  });

  it('honours a custom output directory', () => {
    expect(target(path.join(root, 'docs', 'guide.md'), { outputDirectory: 'translations' })).toBe(
      path.join(root, 'translations', 'docs', 'guide.bilingual.json'),
    );
  });

  it('uses the legacy sibling layout when the setting is empty', () => {
    expect(target(path.join(root, 'docs', 'guide.md'), { outputDirectory: '' })).toBeUndefined();
    expect(legacyImportTargetPath(path.join(root, 'docs', 'guide.md'))).toBe(
      path.join(root, 'docs', 'guide.bilingual.json'),
    );
  });

  it('falls back when there is no workspace or the source is outside it', () => {
    expect(target(path.join(root, 'docs', 'guide.md'), { workspaceFolder: undefined })).toBeUndefined();
    expect(target(path.join(root, '..', 'outside', 'guide.md'))).toBeUndefined();
  });

  it('sanitizes output directories that escape the workspace', () => {
    expect(target(path.join(root, 'guide.md'), { outputDirectory: '../escape' })).toBe(
      path.join(root, '.bilingual', 'guide.bilingual.json'),
    );
    expect(target(path.join(root, 'guide.md'), { outputDirectory: path.resolve('absolute') })).toBe(
      path.join(root, '.bilingual', 'guide.bilingual.json'),
    );
  });

  it('maps guide.md and guide.markdown to the same target', () => {
    expect(target(path.join(root, 'docs', 'guide.md'))).toBe(
      target(path.join(root, 'docs', 'guide.markdown')),
    );
  });
});
