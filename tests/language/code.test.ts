import { describe, expect, it } from 'vitest';
import { normalizeLangCode, sameLanguage } from '../../src/language/code';

describe('language codes', () => {
  it('normalizes BCP-47 casing', () => {
    expect(normalizeLangCode('zh-cn')).toBe('zh-CN');
    expect(normalizeLangCode('EN-us')).toBe('en-US');
    expect(normalizeLangCode('zh-hant-tw')).toBe('zh-Hant-TW');
    expect(normalizeLangCode(' sr-latn ')).toBe('sr-Latn');
    expect(normalizeLangCode('es-419')).toBe('es-419');
  });

  it('rejects invalid tags', () => {
    expect(normalizeLangCode('')).toBe('');
    expect(normalizeLangCode('!')).toBe('');
    expect(normalizeLangCode('en-')).toBe('');
    expect(normalizeLangCode('en_US')).toBe('');
  });

  it('compares languages by subtag prefixes', () => {
    expect(sameLanguage('en', 'en-US')).toBe(true);
    expect(sameLanguage('zh-CN', 'zh')).toBe(true);
    expect(sameLanguage('zh-CN', 'zh-TW')).toBe(false);
    expect(sameLanguage('en', 'fr')).toBe(false);
    expect(sameLanguage('', 'en')).toBe(false);
  });
});
