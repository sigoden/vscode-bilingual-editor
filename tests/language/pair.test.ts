import { describe, expect, it } from 'vitest';
import { resolveDefaultLanguages, resolveImportLanguages } from '../../src/language/pair';

describe('language pairs', () => {
  it('uses the configured pair for new documents', () => {
    expect(resolveDefaultLanguages('en', 'zh-CN')).toEqual({ primary: 'en', secondary: 'zh-CN' });
    expect(resolveDefaultLanguages('zh-CN', 'en')).toEqual({ primary: 'zh-CN', secondary: 'en' });
  });

  it('normalizes configured codes without inventing values', () => {
    expect(resolveDefaultLanguages(' en-us ', 'ZH-cn')).toEqual({
      primary: 'en-US',
      secondary: 'zh-CN',
    });
  });

  it('targets the secondary language when the source is the primary', () => {
    expect(resolveImportLanguages('zh', 'zh-CN', 'en')).toEqual({
      primary: 'zh-CN',
      secondary: 'en',
    });
    expect(resolveImportLanguages('en-US', 'en', 'fr')).toEqual({
      primary: 'en',
      secondary: 'fr',
    });
  });

  it('targets the primary language for any other source', () => {
    expect(resolveImportLanguages('en', 'zh-CN', 'en')).toEqual({
      primary: 'en',
      secondary: 'zh-CN',
    });
    expect(resolveImportLanguages('ja', 'zh-CN', 'en')).toEqual({
      primary: 'ja',
      secondary: 'zh-CN',
    });
  });
});
