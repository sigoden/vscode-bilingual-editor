import { describe, expect, it } from 'vitest';
import { diffFields, isEmptyPatch } from '../../webview/src/components/settingsDiff';

describe('settings diff', () => {
  it('returns only fields that changed', () => {
    const initial = { autoTranslateOnEdit: true, debounceMs: 300, retryCount: 2 };
    const current = { autoTranslateOnEdit: false, debounceMs: 300, retryCount: 3 };

    expect(diffFields(initial, current)).toEqual({ autoTranslateOnEdit: false, retryCount: 3 });
  });

  it('returns an empty patch when nothing changed', () => {
    const initial = { baseUrl: '', model: '', temperature: 0 };
    const current = { baseUrl: '', model: '', temperature: 0 };

    const patch = diffFields(initial, current);

    expect(patch).toEqual({});
    expect(isEmptyPatch(patch)).toBe(true);
  });

  it('detects a value reverted to its initial value as unchanged', () => {
    const initial = { maxConcurrency: 4 };
    const edited = { maxConcurrency: 8 };

    expect(diffFields(initial, edited)).toEqual({ maxConcurrency: 8 });
    expect(diffFields(initial, { maxConcurrency: 4 })).toEqual({});
  });

  it('treats false and zero as real changes', () => {
    const initial = { autoTranslateOnEdit: true, retryCount: 2 };
    const current = { autoTranslateOnEdit: false, retryCount: 0 };

    expect(diffFields(initial, current)).toEqual({ autoTranslateOnEdit: false, retryCount: 0 });
  });
});
