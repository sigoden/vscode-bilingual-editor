import * as path from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { exportMarkdownPath } from '../../src/editor/exportTargetPath';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), 'repo');

interface ExportOptions {
  workspaceFolder?: string;
  outputDirectory?: string;
  lang?: string;
}

function exported(bilingualPath: string, options: ExportOptions = {}): string {
  return exportMarkdownPath({
    bilingualPath,
    workspaceFolder: 'workspaceFolder' in options ? options.workspaceFolder : root,
    outputDirectory: options.outputDirectory ?? '.bilingual',
    ...(options.lang ? { lang: options.lang } : {}),
  });
}

describe('export target paths', () => {
  it('reverses the managed import mapping', () => {
    expect(exported(path.join(root, '.bilingual', 'docs', 'guide.bilingual.json'))).toBe(
      path.join(root, 'docs', 'guide.md'),
    );
    expect(exported(path.join(root, '.bilingual', 'guide.bilingual.json'))).toBe(
      path.join(root, 'guide.md'),
    );
  });

  it('reverses a custom output directory', () => {
    expect(
      exported(path.join(root, 'translations', 'docs', 'guide.bilingual.json'), {
        outputDirectory: 'translations',
      }),
    ).toBe(path.join(root, 'docs', 'guide.md'));
  });

  it('still recognizes .bilingual documents after the setting changes', () => {
    expect(
      exported(path.join(root, '.bilingual', 'docs', 'guide.bilingual.json'), {
        outputDirectory: 'translations',
      }),
    ).toBe(path.join(root, 'docs', 'guide.md'));
  });

  it('falls back to a sibling Markdown for legacy and external documents', () => {
    expect(exported(path.join(root, 'docs', 'guide.bilingual.json'))).toBe(
      path.join(root, 'docs', 'guide.md'),
    );
    expect(
      exported(path.join(root, '..', 'outside', 'guide.bilingual.json'), { workspaceFolder: root }),
    ).toBe(path.join(root, '..', 'outside', 'guide.md'));
    expect(
      exported(path.join(root, 'docs', 'guide.bilingual.json'), { workspaceFolder: undefined }),
    ).toBe(path.join(root, 'docs', 'guide.md'));
  });

  it('adds the target language to derived paths too', () => {
    expect(
      exported(path.join(root, '.bilingual', 'docs', 'guide.bilingual.json'), { lang: 'de' }),
    ).toBe(path.join(root, 'docs', 'guide.de.md'));
  });
});
