import * as path from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { exportMarkdownPath } from '../../src/editor/exportTargetPath';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), 'repo');

interface ExportOptions {
  linkedSourcePath?: string;
  workspaceFolder?: string;
  outputDirectory?: string;
  lang?: string;
}

function exported(bilingualPath: string, options: ExportOptions = {}): string {
  return exportMarkdownPath({
    ...(options.linkedSourcePath ? { linkedSourcePath: options.linkedSourcePath } : {}),
    bilingualPath,
    workspaceFolder: 'workspaceFolder' in options ? options.workspaceFolder : root,
    outputDirectory: options.outputDirectory ?? '.bilingual',
    ...(options.lang ? { lang: options.lang } : {}),
  });
}

describe('export target paths', () => {
  it('uses the linked source Markdown as-is for the source export', () => {
    expect(
      exported(path.join(root, '.bilingual', 'docs', 'guide.bilingual.json'), {
        linkedSourcePath: path.join(root, 'docs', 'guide.md'),
      }),
    ).toBe(path.join(root, 'docs', 'guide.md'));
  });

  it('inserts the target language into the linked source file name', () => {
    expect(
      exported(path.join(root, '.bilingual', 'docs', 'guide.bilingual.json'), {
        linkedSourcePath: path.join(root, 'docs', 'guide.md'),
        lang: 'zh-CN',
      }),
    ).toBe(path.join(root, 'docs', 'guide.zh-CN.md'));
  });

  it('keeps the linked source extension for target exports', () => {
    expect(
      exported(path.join(root, '.bilingual', 'guide.bilingual.json'), {
        linkedSourcePath: path.join(root, 'guide.markdown'),
        lang: 'ja',
      }),
    ).toBe(path.join(root, 'guide.ja.markdown'));
  });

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
