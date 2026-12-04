import { describe, expect, it } from 'vitest';
import type { RetranslateMessage } from '../../src/editor/protocol';
import { forceForRetranslate, forceOnEdit } from '../../src/editor/translationPolicy';

describe('retranslate force policy', () => {
  it('does not force a document-wide retranslate', () => {
    const message: RetranslateMessage = { type: 'retranslate', all: true };
    expect(forceForRetranslate(message)).toBe(false);
  });

  it('forces per-unit block menu requests including write-back', () => {
    const retranslate: RetranslateMessage = {
      type: 'retranslate',
      unitIds: ['b_one'],
      sourceLang: 'en',
      fresh: true,
    };
    const writeBack: RetranslateMessage = {
      type: 'retranslate',
      unitIds: ['b_one'],
      sourceLang: 'zh-CN',
    };
    expect(forceForRetranslate(retranslate)).toBe(true);
    expect(forceForRetranslate(writeBack)).toBe(true);
  });

  it('unlocks the opposite side only for primary-language edits', () => {
    expect(forceOnEdit('en', 'en')).toBe(true);
    expect(forceOnEdit('zh-CN', 'en')).toBe(false);
  });
});
