import { describe, expect, it } from 'vitest';
import { changedSpanRatio, minimalEdit } from '../../src/utils/diff';

describe('minimal text edit', () => {
  it('returns null for identical text', () => {
    expect(minimalEdit('same', 'same')).toBeNull();
  });

  it('computes a single common-prefix/suffix replacement', () => {
    const edit = minimalEdit('hello world', 'hello brave world');
    expect(edit).toEqual({ start: 6, end: 6, text: 'brave ' });
  });

  it('replaces a middle span', () => {
    const edit = minimalEdit('abcdef', 'abXYef');
    expect(edit).toEqual({ start: 2, end: 4, text: 'XY' });
  });

  it('measures large replacements for whole-document fallback', () => {
    const edit = minimalEdit('short', 'x'.repeat(100));
    expect(edit).not.toBeNull();
    expect(changedSpanRatio(edit!, 'short'.length)).toBeGreaterThan(0.6);
  });
});
