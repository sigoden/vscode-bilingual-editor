import { describe, expect, it } from 'vitest';
import {
  codeSkeleton,
  commentSyntaxFor,
  hasTranslatableComments,
  mapCommentBodies,
  sameCodeSkeleton,
} from '../../src/document/code/comments';

describe('comment syntax', () => {
  it('recognizes C-style comments without touching strings', () => {
    const syntax = commentSyntaxFor('ts');
    const source = 'const url = "http://example.com"; // note';
    expect(hasTranslatableComments(source, syntax)).toBe(true);
    expect(
      sameCodeSkeleton(source, 'const url = "http://example.com"; // 注释', syntax),
    ).toBe(true);
  });

  it('treats preprocessor directives as code', () => {
    const syntax = commentSyntaxFor(undefined);
    const source = '#include <stdio.h>\nint main(void) { return 0; }';
    expect(hasTranslatableComments(source, syntax)).toBe(false);
    expect(
      sameCodeSkeleton(source, '#include <stdlib.h>\nint main(void) { return 0; }', syntax),
    ).toBe(false);
  });

  it('keeps shebangs unchanged even in hash-comment languages', () => {
    const syntax = commentSyntaxFor('python');
    const source = '#!/usr/bin/env python\n# note\nprint(1)';
    expect(sameCodeSkeleton(source, '#!/usr/bin/env python3\n# 注释\nprint(1)', syntax)).toBe(false);
    expect(sameCodeSkeleton(source, '#!/usr/bin/env python\n# 注释\nprint(1)', syntax)).toBe(true);
  });

  it('accepts guarded hash comments in unknown languages', () => {
    const syntax = commentSyntaxFor(undefined);
    expect(hasTranslatableComments('# full line\nx = 1', syntax)).toBe(true);
    expect(hasTranslatableComments('x = 1  # trailing', syntax)).toBe(true);
    expect(hasTranslatableComments('color: #fff;', syntax)).toBe(false);
    expect(hasTranslatableComments('x #comment', syntax)).toBe(false);
    expect(hasTranslatableComments('$#', syntax)).toBe(false);
  });

  it('ignores hash markers inside shell parameter expansions', () => {
    const syntax = commentSyntaxFor('bash');
    expect(hasTranslatableComments('echo ${#path}', syntax)).toBe(false);
    expect(hasTranslatableComments('# comment', syntax)).toBe(true);
  });

  it('supports HTML comments', () => {
    const syntax = commentSyntaxFor('html');
    const source = '<!-- note -->\n<p>Text</p>';
    expect(hasTranslatableComments(source, syntax)).toBe(true);
    expect(sameCodeSkeleton(source, '<!-- 注释 -->\n<p>Text</p>', syntax)).toBe(true);
  });
});

describe('code skeleton', () => {
  it('keeps blocks on the same number of lines', () => {
    const syntax = commentSyntaxFor('ts');
    const source = '/*\n * note\n * more\n */\nrun();';
    const translated = '/*\n * 注释\n * 更多\n */\nrun();';
    expect(codeSkeleton(source, syntax)).not.toBe(source);
    expect(sameCodeSkeleton(source, translated, syntax)).toBe(true);

    const collapsed = '/* 注释 */\nrun();';
    expect(sameCodeSkeleton(source, collapsed, syntax)).toBe(false);
  });

  it('rejects edits that remove a comment marker', () => {
    const syntax = commentSyntaxFor('ts');
    expect(sameCodeSkeleton('// note\nrun();', '注释\nrun();', syntax)).toBe(false);
  });

  it('ignores CRLF and trailing whitespace differences', () => {
    const syntax = commentSyntaxFor('ts');
    expect(sameCodeSkeleton('run(); // note\r\n', 'run(); // 注释   \n', syntax)).toBe(true);
  });

  it('maps only comment bodies', () => {
    const syntax = commentSyntaxFor('ts');
    const output = mapCommentBodies('run(); // note', syntax, (body) => `«${body}»`);
    expect(output).toBe('run(); //« note»');
    expect(sameCodeSkeleton('run(); // note', output, syntax)).toBe(true);
  });
});
